/* ─────────────────────────────────────────────
   app.js — ResumeIQ — BuildHybridAI 2026
   Landing page: cursor, particles, counters, tilt, nav scroll
   ───────────────────────────────────────────── */

// ══ CUSTOM CURSOR ══
const curDot  = document.getElementById('curDot');
const curRing = document.getElementById('curRing');
let mouseX = 0, mouseY = 0, ringX = 0, ringY = 0;

if (curDot && curRing) {
  document.addEventListener('mousemove', e => {
    mouseX = e.clientX; mouseY = e.clientY;
    curDot.style.left = mouseX + 'px';
    curDot.style.top  = mouseY + 'px';
  });
  (function animateRing() {
    ringX += (mouseX - ringX) * 0.1;
    ringY += (mouseY - ringY) * 0.1;
    curRing.style.left = ringX + 'px';
    curRing.style.top  = ringY + 'px';
    requestAnimationFrame(animateRing);
  })();
  document.addEventListener('mousedown', () => { curDot.style.transform = 'translate(-50%,-50%) scale(1.8)' });
  document.addEventListener('mouseup',   () => { curDot.style.transform = 'translate(-50%,-50%) scale(1)' });
}

// ══ NAVBAR SCROLL ══
const nav = document.getElementById('nav');
if (nav) {
  window.addEventListener('scroll', () => nav.classList.toggle('scrolled', window.scrollY > 40), { passive: true });
}

// ══ HAMBURGER ══
const ham = document.getElementById('ham');
const mobileMenu = document.getElementById('mobileMenu');
if (ham && mobileMenu) {
  ham.addEventListener('click', () => mobileMenu.classList.toggle('open'));
}

// ══ PARTICLE CANVAS ══
const canvas = document.getElementById('particleCanvas');
if (canvas) {
  const ctx = canvas.getContext('2d');
  function resize() { canvas.width = window.innerWidth; canvas.height = window.innerHeight; }
  resize();
  window.addEventListener('resize', resize, { passive: true });

  const COLORS = ['#6366f1', '#8b5cf6', '#f43f5e', '#0ea5e9', '#10b981'];
  const particles = [];
  const COUNT = 65;

  class Particle {
    reset() {
      this.x  = Math.random() * canvas.width;
      this.y  = Math.random() * canvas.height;
      this.r  = Math.random() * 1.5 + 0.3;
      this.vx = (Math.random() - 0.5) * 0.25;
      this.vy = (Math.random() - 0.5) * 0.25;
      this.alpha = Math.random() * 0.4 + 0.08;
      this.color = COLORS[Math.floor(Math.random() * COLORS.length)];
    }
    constructor() { this.reset(); }
    update() {
      this.x += this.vx; this.y += this.vy;
      if (this.x < 0 || this.x > canvas.width || this.y < 0 || this.y > canvas.height) this.reset();
    }
    draw() {
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.r, 0, Math.PI * 2);
      ctx.fillStyle = this.color;
      ctx.globalAlpha = this.alpha;
      ctx.fill();
    }
  }

  for (let i = 0; i < COUNT; i++) particles.push(new Particle());

  // Connection lines
  function drawLines() {
    ctx.lineWidth = 0.4;
    for (let i = 0; i < particles.length; i++) {
      for (let j = i + 1; j < particles.length; j++) {
        const dx = particles[i].x - particles[j].x;
        const dy = particles[i].y - particles[j].y;
        const dist = Math.sqrt(dx*dx + dy*dy);
        if (dist < 110) {
          ctx.beginPath();
          ctx.moveTo(particles[i].x, particles[i].y);
          ctx.lineTo(particles[j].x, particles[j].y);
          ctx.globalAlpha = (1 - dist/110) * 0.12;
          ctx.strokeStyle = '#6366f1';
          ctx.stroke();
        }
      }
    }
  }

  (function animate() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    particles.forEach(p => { p.update(); p.draw(); });
    drawLines();
    ctx.globalAlpha = 1;
    requestAnimationFrame(animate);
  })();
}

// ══ COUNTER ANIMATION ══
function animateCounter(el) {
  const target = parseInt(el.dataset.to || el.textContent);
  const duration = 1800;
  const start = performance.now();
  (function step(now) {
    const pct = Math.min((now - start) / duration, 1);
    const ease = 1 - Math.pow(1 - pct, 3);
    el.textContent = Math.round(ease * target);
    if (pct < 1) requestAnimationFrame(step);
  })(start);
}

const counterObs = new IntersectionObserver(entries => {
  entries.forEach(e => {
    if (e.isIntersecting) {
      e.target.querySelectorAll('.hstat-n[data-to]').forEach(animateCounter);
      counterObs.unobserve(e.target);
    }
  });
}, { threshold: 0.3 });
document.querySelectorAll('.hero-stats').forEach(el => counterObs.observe(el));

// ══ TILT EFFECT ══
document.querySelectorAll('[data-tilt]').forEach(card => {
  card.addEventListener('mousemove', e => {
    const r = card.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width  - 0.5;
    const y = (e.clientY - r.top)  / r.height - 0.5;
    card.style.transform = `perspective(900px) rotateY(${x * 7}deg) rotateX(${-y * 7}deg) translateZ(4px)`;
  });
  card.addEventListener('mouseleave', () => {
    card.style.transform = '';
  });
});

// ══ SCROLL REVEAL ══
const revObs = new IntersectionObserver(entries => {
  entries.forEach(e => {
    if (e.isIntersecting) {
      e.target.style.opacity = '1';
      e.target.style.transform = 'translateY(0)';
    }
  });
}, { threshold: 0.1 });

document.querySelectorAll('.feat-card, .stack-card, .crit-card, .flow-node').forEach(el => {
  el.style.opacity = '0';
  el.style.transform = 'translateY(24px)';
  el.style.transition = 'opacity .6s ease, transform .6s ease';
  revObs.observe(el);
});

// ══ DEMO FUNCTION (landing page inline demo) ══
// Delegates to hybrid-ai.js runDemo() — defined in index.html inline
