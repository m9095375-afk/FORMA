"""Локальный HTTP-сервер FORMA: страницы, аккаунты, сессии и заказы."""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import math
import os
import re
import secrets
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit


PROJECT_ROOT = Path(__file__).resolve().parent
DATABASE_DIRECTORY = PROJECT_ROOT / "data"
DATABASE_PATH = DATABASE_DIRECTORY / "forma.sqlite"
SCHEMA_PATH = PROJECT_ROOT / "database" / "schema.sql"
PRODUCTS_PATH = PROJECT_ROOT / "products.json"
HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8000"))
SESSION_COOKIE_NAME = "forma_session"
SESSION_LIFETIME_SECONDS = 60 * 60 * 24 * 7
SESSION_SECRET = os.environ.get("FORMA_SESSION_SECRET")
PRODUCTION = os.environ.get("NODE_ENV", "").lower() == "production"
PASSWORD_MIN_LENGTH = 8
PASSWORD_MAX_LENGTH = 128
MAX_JSON_BODY_BYTES = 16_384
DATABASE_LOCAL = threading.local()

if PRODUCTION and not os.environ.get("FORMA_SESSION_SECRET"):
    raise RuntimeError("Перед запуском в production задайте FORMA_SESSION_SECRET.")
if not SESSION_SECRET:
    # Локальный ключ случайный; он не вшит в исходный код и меняется при перезапуске.
    SESSION_SECRET = secrets.token_urlsafe(32)

with PRODUCTS_PATH.open("r", encoding="utf-8") as products_file:
    PRODUCT_LIST = json.load(products_file)
PRODUCTS = {int(product["id"]): product for product in PRODUCT_LIST}


def open_database() -> sqlite3.Connection:
    """Открывает отдельное SQLite-соединение для текущего потока."""
    connection = getattr(DATABASE_LOCAL, "connection", None)
    if connection is None:
        connection = sqlite3.connect(
            DATABASE_PATH, timeout=5, isolation_level=None
        )
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("PRAGMA busy_timeout = 5000")
        DATABASE_LOCAL.connection = connection
    return connection


def initialize_database() -> None:
    """Создаёт таблицы и обновляет старую базу без потери заказов."""
    DATABASE_DIRECTORY.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DATABASE_PATH, timeout=5, isolation_level=None)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA journal_mode = WAL")
    connection.execute("PRAGMA busy_timeout = 5000")
    try:
        connection.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))

        order_columns = {
            row["name"] for row in connection.execute("PRAGMA table_info(orders)")
        }
        if "user_id" not in order_columns:
            connection.execute(
                "ALTER TABLE orders ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE"
            )
        if "order_reference" not in order_columns:
            connection.execute("ALTER TABLE orders ADD COLUMN order_reference TEXT")

        definition = connection.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'orders'"
        ).fetchone()
        if definition and "BETWEEN 1 AND 3" in (definition[0] or ""):
            try:
                connection.executescript(
                    """
                    BEGIN IMMEDIATE;
                    CREATE TABLE orders_new (
                      id INTEGER PRIMARY KEY,
                      order_reference TEXT,
                      customer_name TEXT NOT NULL,
                      email TEXT NOT NULL,
                      phone TEXT NOT NULL,
                      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                      product_sku TEXT NOT NULL,
                      product_name TEXT NOT NULL,
                      quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99),
                      unit_price INTEGER NOT NULL CHECK (unit_price > 0),
                      total_price INTEGER NOT NULL CHECK (total_price = quantity * unit_price),
                      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                    ) STRICT;
                    INSERT INTO orders_new (
                      id, order_reference, customer_name, email, phone, user_id,
                      product_sku, product_name, quantity, unit_price, total_price, created_at
                    )
                    SELECT
                      id, order_reference, customer_name, email, phone, user_id,
                      product_sku, product_name, quantity, unit_price, total_price, created_at
                    FROM orders;
                    DROP TABLE orders;
                    ALTER TABLE orders_new RENAME TO orders;
                    COMMIT;
                    """
                )
            except Exception:
                if connection.in_transaction:
                    connection.execute("ROLLBACK")
                raise

        connection.execute(
            "CREATE INDEX IF NOT EXISTS orders_reference_idx ON orders (order_reference)"
        )
        connection.execute("PRAGMA user_version = 4")
    finally:
        connection.close()


def b64url_encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).decode("ascii").rstrip("=")


def b64url_decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def make_session_cookie(user: dict) -> str:
    session = {
        "id": user["id"],
        "name": user["name"],
        "email": user["email"],
        "expiresAt": int((time.time() + SESSION_LIFETIME_SECONDS) * 1000),
    }
    payload = b64url_encode(
        json.dumps(session, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    )
    signature = hmac.new(
        SESSION_SECRET.encode("utf-8"), payload.encode("ascii"), hashlib.sha256
    ).digest()
    cookie = (
        f"{SESSION_COOKIE_NAME}={payload}.{b64url_encode(signature)}; "
        f"HttpOnly; SameSite=Strict; Path=/; Max-Age={SESSION_LIFETIME_SECONDS}"
    )
    if PRODUCTION:
        cookie += "; Secure"
    return cookie


def expired_session_cookie() -> str:
    return f"{SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"


def get_session(handler: BaseHTTPRequestHandler) -> dict | None:
    cookie_header = handler.headers.get("Cookie", "")
    cookie_prefix = f"{SESSION_COOKIE_NAME}="
    entry = next(
        (part.strip() for part in cookie_header.split(";") if part.strip().startswith(cookie_prefix)),
        None,
    )
    if not entry:
        return None

    try:
        payload, supplied_signature = entry[len(cookie_prefix) :].split(".", 1)
        expected_signature = hmac.new(
            SESSION_SECRET.encode("utf-8"), payload.encode("ascii"), hashlib.sha256
        ).digest()
        actual_signature = b64url_decode(supplied_signature)
        if not hmac.compare_digest(actual_signature, expected_signature):
            return None
        session = json.loads(b64url_decode(payload).decode("utf-8"))
        if int(session["expiresAt"]) <= int(time.time() * 1000):
            return None
        user_id = as_integer(session.get("id"))
        if user_id is None:
            return None
        user = open_database().execute(
            "SELECT id, name, email FROM users WHERE id = ?", (user_id,)
        ).fetchone()
        if user is None:
            return None
        return {"id": user["id"], "name": user["name"], "email": user["email"]}
    except (ValueError, KeyError, TypeError, UnicodeDecodeError, json.JSONDecodeError, binascii.Error):
        return None


def hash_password(password: str, salt: str) -> bytes:
    """Использует прежние параметры scrypt, сохраняя совместимость аккаунтов."""
    return hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=32_768,
        r=8,
        p=1,
        dklen=64,
        maxmem=64 * 1024 * 1024,
    )


def is_valid_email(email: str) -> bool:
    return len(email) <= 254 and re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email) is not None


def as_integer(value) -> int | None:
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    if not math.isfinite(number) or not number.is_integer():
        return None
    return int(number)


class RequestError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


class FormaRequestHandler(BaseHTTPRequestHandler):
    server_version = "FORMA-Python/1.0"

    def do_GET(self):
        self.dispatch_request()

    def do_HEAD(self):
        self.dispatch_request()

    def do_POST(self):
        self.dispatch_request()

    def do_DELETE(self):
        self.dispatch_request()

    def dispatch_request(self):
        try:
            pathname = unquote(urlsplit(self.path).path)
        except ValueError:
            self.send_json(400, {"error": "Некорректный адрес запроса."})
            return

        if pathname.startswith("/api/"):
            try:
                self.handle_api(pathname)
            except RequestError as error:
                self.send_json(error.status, {"error": str(error)})
            except Exception:
                self.log_error("Внутренняя ошибка при обработке API-запроса.")
                self.send_json(500, {"error": "Внутренняя ошибка сервера."})
            return

        self.serve_static(pathname)

    def send_json(self, status: int, body: dict, headers: dict | None = None):
        content = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if headers:
            for name, value in headers.items():
                self.send_header(name, value)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)

    def read_json(self) -> dict:
        raw_length = self.headers.get("Content-Length", "0")
        try:
            content_length = int(raw_length)
        except ValueError as error:
            raise RequestError(400, "Некорректный JSON.") from error
        if content_length < 0:
            raise RequestError(400, "Некорректный JSON.")
        if content_length > MAX_JSON_BODY_BYTES:
            raise RequestError(413, "Размер запроса слишком большой.")
        try:
            body = json.loads(self.rfile.read(content_length).decode("utf-8") or "{}")
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise RequestError(400, "Некорректный JSON.") from error
        if not isinstance(body, dict):
            raise RequestError(400, "Некорректный JSON.")
        return body

    def handle_api(self, pathname: str):
        if self.command == "GET" and pathname == "/api/me":
            session = get_session(self)
            user = {"name": session["name"], "email": session["email"]} if session else None
            self.send_json(200, {"user": user})
            return

        if self.command == "POST" and pathname == "/api/register":
            self.register_account()
            return

        if self.command == "POST" and pathname == "/api/login":
            self.login_account()
            return

        if self.command == "POST" and pathname == "/api/logout":
            self.send_json(200, {"user": None}, {"Set-Cookie": expired_session_cookie()})
            return

        if self.command == "DELETE" and pathname == "/api/account":
            self.remove_account()
            return

        if self.command == "POST" and pathname == "/api/orders":
            self.create_order()
            return

        self.send_json(404, {"error": "API-маршрут не найден."})

    def register_account(self):
        body = self.read_json()
        name = str(body.get("name") or "").strip()
        email = str(body.get("email") or "").strip().lower()
        password = str(body.get("password") or "")

        if not 2 <= len(name) <= 80:
            raise RequestError(400, "Введите имя длиной от 2 до 80 символов.")
        if not is_valid_email(email):
            raise RequestError(400, "Проверьте адрес электронной почты.")
        if not PASSWORD_MIN_LENGTH <= len(password) <= PASSWORD_MAX_LENGTH:
            raise RequestError(400, "Пароль должен содержать от 8 до 128 символов.")
        if not password.strip():
            raise RequestError(400, "Пароль не может состоять только из пробелов.")
        if body.get("consent") is not True:
            raise RequestError(400, "Подтвердите согласие для регистрации.")

        salt = secrets.token_bytes(16).hex()
        password_hash = hash_password(password, salt).hex()
        connection = open_database()
        try:
            connection.execute("BEGIN IMMEDIATE")
            existing = connection.execute(
                "SELECT id FROM users WHERE email = ?", (email,)
            ).fetchone()
            if existing:
                connection.execute("ROLLBACK")
                raise RequestError(409, "Аккаунт с таким email уже зарегистрирован.")
            cursor = connection.execute(
                "INSERT INTO users (name, email, password_salt, password_hash) VALUES (?, ?, ?, ?)",
                (name, email, salt, password_hash),
            )
            user_id = int(cursor.lastrowid)
            connection.execute(
                "UPDATE orders SET user_id = ? WHERE user_id IS NULL AND email = ?",
                (user_id, email),
            )
            connection.execute("COMMIT")
        except RequestError:
            raise
        except sqlite3.IntegrityError as error:
            if connection.in_transaction:
                connection.execute("ROLLBACK")
            raise RequestError(409, "Аккаунт с таким email уже зарегистрирован.") from error
        except Exception:
            if connection.in_transaction:
                connection.execute("ROLLBACK")
            raise

        self.send_json(201, {"user": {"id": user_id, "name": name, "email": email}})

    def login_account(self):
        body = self.read_json()
        email = str(body.get("email") or "").strip().lower()
        password = str(body.get("password") or "")
        account = open_database().execute(
            "SELECT id, name, email, password_salt, password_hash FROM users WHERE email = ?",
            (email,),
        ).fetchone()

        if (
            not account
            or not PASSWORD_MIN_LENGTH <= len(password) <= PASSWORD_MAX_LENGTH
            or not password.strip()
        ):
            raise RequestError(401, "Неверный email или пароль.")
        expected_hash = bytes.fromhex(account["password_hash"])
        supplied_hash = hash_password(password, account["password_salt"])
        if not hmac.compare_digest(expected_hash, supplied_hash):
            raise RequestError(401, "Неверный email или пароль.")

        user = {"id": account["id"], "name": account["name"], "email": account["email"]}
        connection = open_database()
        connection.execute(
            "UPDATE orders SET user_id = ? WHERE user_id IS NULL AND email = ?",
            (user["id"], user["email"]),
        )
        self.send_json(200, {"user": user}, {"Set-Cookie": make_session_cookie(user)})

    def remove_account(self):
        session = get_session(self)
        if not session:
            raise RequestError(401, "Войдите в аккаунт перед его удалением.")
        connection = open_database()
        try:
            connection.execute("BEGIN IMMEDIATE")
            cursor = connection.execute("DELETE FROM users WHERE id = ?", (session["id"],))
            if cursor.rowcount == 0:
                connection.execute("ROLLBACK")
                self.send_json(
                    404,
                    {"error": "Аккаунт уже удалён или не найден."},
                    {"Set-Cookie": expired_session_cookie()},
                )
                return
            connection.execute("COMMIT")
        except Exception:
            if connection.in_transaction:
                connection.execute("ROLLBACK")
            raise
        self.send_json(200, {"deleted": True}, {"Set-Cookie": expired_session_cookie()})

    def create_order(self):
        session = get_session(self)
        if not session:
            raise RequestError(401, "Войдите в аккаунт, чтобы оформить заказ.")

        body = self.read_json()
        name = str(body.get("name") or "").strip()
        email = str(body.get("email") or "").strip().lower()
        phone = str(body.get("phone") or "").strip()
        requested_items = body.get("items") if isinstance(body.get("items"), list) else []

        if not 2 <= len(name) <= 80:
            raise RequestError(400, "Введите имя длиной от 2 до 80 символов.")
        if not is_valid_email(email):
            raise RequestError(400, "Проверьте адрес электронной почты.")
        if re.fullmatch(r"[+0-9()\-\s]{7,20}", phone) is None:
            raise RequestError(400, "Проверьте номер телефона.")
        if not 1 <= len(requested_items) <= len(PRODUCTS):
            raise RequestError(400, "Корзина пуста или содержит слишком много позиций.")

        order_items = []
        seen_product_ids = set()
        for item in requested_items:
            if not isinstance(item, dict):
                raise RequestError(400, "В корзине есть неизвестный или повторяющийся товар.")
            product_id = as_integer(item.get("productId"))
            quantity = as_integer(item.get("quantity"))
            product = PRODUCTS.get(product_id)
            if product is None or product_id in seen_product_ids:
                raise RequestError(400, "В корзине есть неизвестный или повторяющийся товар.")
            if quantity is None or not 1 <= quantity <= 99:
                raise RequestError(400, "Количество одного товара должно быть от 1 до 99.")
            seen_product_ids.add(product_id)
            order_items.append((product, quantity))
        if body.get("consent") is not True:
            raise RequestError(400, "Нужно подтвердить согласие для отправки заявки.")

        total = sum(quantity * product["price"] for product, quantity in order_items)
        total_quantity = sum(quantity for _, quantity in order_items)
        reference = (
            f"FORMA-{int(time.time() * 1000):x}-{secrets.token_hex(3)}"
        ).upper()
        connection = open_database()
        try:
            connection.execute("BEGIN IMMEDIATE")
            for product, quantity in order_items:
                connection.execute(
                    """
                    INSERT INTO orders (
                      order_reference, customer_name, email, phone, user_id,
                      product_sku, product_name, quantity, unit_price, total_price
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        reference,
                        name,
                        email,
                        phone,
                        session["id"],
                        product["sku"],
                        product["name"],
                        quantity,
                        product["price"],
                        quantity * product["price"],
                    ),
                )
            connection.execute("COMMIT")
        except Exception:
            if connection.in_transaction:
                connection.execute("ROLLBACK")
            raise

        self.send_json(
            201,
            {
                "order": {
                    "id": reference,
                    "quantity": total_quantity,
                    "total": total,
                    "itemCount": len(order_items),
                }
            },
        )

    def serve_static(self, pathname: str):
        if self.command not in ("GET", "HEAD"):
            self.send_response(405)
            self.send_header("Allow", "GET, HEAD")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        requested_path = "/index.html" if pathname == "/" else pathname
        relative_path = requested_path.lstrip("/")
        file_path = (PROJECT_ROOT / relative_path).resolve()
        try:
            file_path.relative_to(PROJECT_ROOT)
        except ValueError:
            self.send_error(404, "Not found")
            return

        normalized_path = file_path.relative_to(PROJECT_ROOT).as_posix()
        public_files = {
            "index.html",
            "catalog.html",
            "product.html",
            "contacts.html",
            "cart.html",
            "styles.css",
            "common.js",
            "index.js",
            "catalog.js",
            "product.js",
            "contacts.js",
            "cart.js",
            "cart-page.js",
            "products.json",
            "images/logo.svg",
        }
        is_furniture_photo = re.fullmatch(
            r"images/(?:[^/]+|products/[a-z0-9-]+)\.(?:jpg|jpeg|png|webp)",
            normalized_path,
            flags=re.IGNORECASE,
        ) is not None
        if normalized_path not in public_files and not is_furniture_photo:
            self.send_error(404, "Not found")
            return

        content_types = {
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".js": "text/javascript; charset=utf-8",
            ".json": "application/json; charset=utf-8",
            ".svg": "image/svg+xml",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".png": "image/png",
            ".webp": "image/webp",
        }
        content_type = content_types.get(file_path.suffix.lower())
        if not content_type:
            self.send_error(404, "Not found")
            return
        try:
            content = file_path.read_bytes()
        except FileNotFoundError:
            self.send_error(404, "Not found")
            return
        except OSError:
            self.send_error(500, "Internal Server Error")
            return

        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)


class FormaHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main() -> None:
    initialize_database()
    server = FormaHTTPServer((HOST, PORT), FormaRequestHandler)
    print(f"FORMA запущен: http://{HOST}:{PORT}", flush=True)
    print(f"SQLite: {DATABASE_PATH}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nОстанавливаю сервер…", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
