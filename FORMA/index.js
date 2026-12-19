
(() => {
  const sections = document.querySelectorAll('.intro, .collection, .quote-band');
  if (!('IntersectionObserver' in window)) return;

  sections.forEach(section => section.classList.add('reveal-on-scroll'));

  const observer = new IntersectionObserver((entries, currentObserver) => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-visible');
      currentObserver.unobserve(entry.target);
    });
  }, { threshold: 0.12 });

  sections.forEach(section => observer.observe(section));
})();
