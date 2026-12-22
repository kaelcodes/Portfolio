(function () {
  'use strict';

  window.initIdLanyard = function (stage, card, svg) {
    var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var x = 0, y = 0, vx = 0, vy = 0, angle = 0, spin = 0;
    var drag = null, frame = 0, last = 0;
    svg.setAttribute('class', 'id-lanyard');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML =
      '<defs><linearGradient id="strapGradient" x1="0" x2="1" y1="0" y2=".3">' +
      '<stop offset="0" stop-color="#122a48"/><stop offset=".35" stop-color="#31577b"/>' +
      '<stop offset=".65" stop-color="#244360"/><stop offset="1" stop-color="#111f38"/>' +
      '</linearGradient></defs>' +
      [0, 1].map(function (side) {
        return '<g data-side="' + side + '">' +
          ['strap-edge', 'strap-face', 'strap-weave', 'strap-stitch'].map(function (name) {
            return '<path class="' + name + '"/>';
          }).join('') + '</g>';
      }).join('');

    function length() {
      return window.matchMedia('(max-width: 760px)').matches ? 92 : 114;
    }
    function restY() { return length() + 8; }
    function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
    function paint() {
      var center = stage.clientWidth / 2;
      var end = center + x;
      var startY = -Math.min(300, stage.getBoundingClientRect().top + window.scrollY + 12);
      card.style.left = end + 'px';
      card.style.top = y + 'px';
      card.style.transform = 'translateX(-50%) rotate(' + angle + 'rad)';
      svg.setAttribute('viewBox', '0 0 ' + stage.clientWidth + ' ' + stage.clientHeight);
      Array.prototype.forEach.call(svg.querySelectorAll('g[data-side]'), function (group, side) {
        var sign = side ? 1 : -1;
        var start = center + sign * 48;
        var finish = end + sign * 5;
        var bend = x * .14;
        var path = 'M ' + start + ' ' + startY + ' C ' + (start + bend) + ' ' + (startY + (y - startY) * .38) +
          ' ' + (finish + bend) + ' ' + (y * .72) + ' ' + finish + ' ' + (y - 7);
        Array.prototype.forEach.call(group.querySelectorAll('path'), function (p) { p.setAttribute('d', path); });
      });
    }
    function tick(time) {
      frame = 0;
      if (drag) { last = 0; return; }
      var dt = last ? Math.min((time - last) / 1000, .032) : 1 / 60;
      last = time;
      var steps = Math.max(1, Math.ceil(dt / .008));
      var h = dt / steps;
      for (var i = 0; i < steps; i++) {
        var radius = Math.max(1, Math.hypot(x, y));
        var radialSpeed = (vx * x + vy * y) / radius;
        var tension = 110 * (radius - length()) + 11 * radialSpeed;
        vx += (-tension * x / radius - .65 * vx) * h;
        vy += (780 - tension * y / radius - .65 * vy) * h;
        x += vx * h;
        y += vy * h;
        var target = -.62 * Math.atan2(x, y);
        spin += (46 * (target - angle) - 8 * spin) * h;
        angle += spin * h;
      }
      paint();
      if (Math.abs(x) + Math.abs(y - restY()) + Math.abs(vx) + Math.abs(vy) +
          Math.abs(angle) * 20 + Math.abs(spin) * 10 < 1.2) {
        x = vx = vy = angle = spin = 0;
        y = restY();
        last = 0;
        paint();
      } else {
        frame = requestAnimationFrame(tick);
      }
    }
    function animate() {
      if (reduced) {
        x = vx = vy = angle = spin = 0;
        y = restY();
        paint();
      } else if (!frame) {
        last = 0;
        frame = requestAnimationFrame(tick);
      }
    }
    function stopFrame() {
      if (frame) cancelAnimationFrame(frame);
      frame = last = 0;
    }
    card.addEventListener('pointerdown', function (event) {
      if (drag || (event.pointerType === 'mouse' && event.button !== 0)) return;
      event.preventDefault();
      stopFrame();
      drag = { id: event.pointerId, px: event.clientX, py: event.clientY,
        x: x, y: y, lastX: event.clientX, lastY: event.clientY, time: event.timeStamp };
      vx = vy = spin = 0;
      card.classList.add('is-dragging');
      card.setPointerCapture(event.pointerId);
    });
    card.addEventListener('pointermove', function (event) {
      if (!drag || event.pointerId !== drag.id) return;
      var dt = Math.max(8, event.timeStamp - drag.time) / 1000;
      vx = clamp((event.clientX - drag.lastX) / dt, -900, 900);
      vy = clamp((event.clientY - drag.lastY) / dt, -900, 900);
      x = clamp(drag.x + event.clientX - drag.px, -stage.clientWidth * .42, stage.clientWidth * .42);
      y = clamp(drag.y + event.clientY - drag.py, 48, restY() + 95);
      angle = clamp(-Math.atan2(x, y) * .62 + vx * .00014, -.42, .42);
      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
      drag.time = event.timeStamp;
      paint();
    });
    function release(event) {
      if (!drag || event.pointerId !== drag.id) return;
      if (event.timeStamp - drag.time > 90 || event.type === 'pointercancel') vx = vy = 0;
      drag = null;
      card.classList.remove('is-dragging');
      animate();
    }
    card.addEventListener('pointerup', release);
    card.addEventListener('pointercancel', release);
    card.addEventListener('lostpointercapture', release);
    card.addEventListener('keydown', function (event) {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape'].indexOf(event.key) < 0) return;
      event.preventDefault();
      stopFrame();
      if (event.key === 'Escape') {
        x = vx = vy = angle = spin = 0;
        y = restY();
      } else {
        x = clamp(x + (event.key === 'ArrowLeft' ? -40 : event.key === 'ArrowRight' ? 40 : 0),
          -stage.clientWidth * .42, stage.clientWidth * .42);
        y = clamp(y + (event.key === 'ArrowDown' ? 24 : event.key === 'ArrowUp' ? -24 : 0), 48, restY() + 95);
        vx = vy = 0;
        angle = -.62 * Math.atan2(x, y);
      }
      paint();
      if (event.key !== 'Escape') animate();
    });
    window.addEventListener('resize', function () {
      if (!drag) {
        stopFrame();
        x = vx = vy = angle = spin = 0;
        y = restY();
      }
      paint();
    }, { passive: true });
    if (window.ResizeObserver) {
      new ResizeObserver(paint).observe(stage);
    }
    y = restY();
    paint();
  };
})();
