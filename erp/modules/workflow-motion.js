// All pivots are percentages of the original square art, at the neck or elbow.
const poses = {
  quotation: { neck: '45% 41%', elbow: '27% 59%', breath: 4230, cycle: 4650,
    turns: [0, -2.6, -.5, -3.2, -.7, -1.6, 0], beats: [0, .19, .29, .4, .52, .76, 1] },
  projects: { neck: '48% 41%', elbow: '26% 53%', breath: 4790, cycle: 6820,
    turns: [0, 3.2, 1, -2.8, 0], beats: [0, .25, .49, .73, 1] },
  purchase: { neck: '40% 40%', elbow: '23% 58%', breath: 3670, cycle: 5200,
    turns: [0, -2.9, -.4, -2.5, -.6, -3.1, 0], beats: [0, .16, .26, .36, .6, .75, 1] },
  delivery: { neck: '46% 35%', elbow: '27% 54%', breath: 4470, cycle: 7350,
    turns: [0, -1.1, -4.6, -2.1, 0], beats: [0, .22, .47, .65, 1] },
  guarantee: { neck: '48% 38%', elbow: '25% 54%', breath: 5060, cycle: 6280,
    turns: [0, -3.1, -.3, -2.5, 0], beats: [0, .29, .46, .72, 1] },
  finance: { neck: '42% 36%', elbow: '26% 55%', breath: 3970, cycle: 7900,
    turns: [0, -1.6, -3.4, -.9, 0], beats: [0, .23, .46, .72, 1] },
};

function addLayer(parent, name) {
  const layer = document.createElement('span');
  layer.className = 'workflow-motion-' + name;
  parent.append(layer);
  return layer;
}

function loop(element, transforms, duration, offsets = []) {
  const animation = element.animate(transforms.map((transform, index) => ({
    transform, offset: offsets[index] ?? null, easing: 'ease-in-out',
  })), { duration, iterations: Infinity });
  animation.pause();
  animation.currentTime = 0;
  return animation;
}

function buildRig(figure, art, pose) {
  const rig = addLayer(figure, 'rig');
  rig.setAttribute('aria-hidden', 'true');
  rig.style.setProperty('--workflow-motion-atlas', `url("${art.src}")`);
  const body = addLayer(rig, 'body');
  const head = addLayer(body, 'head');
  const hand = addLayer(body, 'hand');
  head.style.transformOrigin = pose.neck;
  hand.style.transformOrigin = pose.elbow;
  // The desk is one static layer. Each other layer keeps its original proportions.
  const animations = [
    loop(body, ['translateY(0)', 'translateY(-.42%)', 'translateY(0)'], pose.breath),
    loop(head, ['rotate(0deg)', 'rotate(-1.2deg)', 'rotate(.9deg)', 'rotate(0deg)'], pose.breath * 1.6),
    loop(hand, pose.turns.map((angle) => `rotate(${angle}deg)`), pose.cycle, pose.beats),
  ];
  figure.classList.add('is-animated');
  return { rig, animations };
}

// Translate a track-width layer so resizing never needs a new timer or a measured distance.
// Fade at each desk to keep the number readable. No carousel or scroll changes.
function paperLoop(sheet, count) {
  const frames = [];
  for (let i = 0; i < count - 1; i++) {
    for (const [fraction, opacity, lift, angle] of [[0, 0, 0, -2], [.12, 1, -3, -3], [.5, 1, -14, 1], [.88, 1, -3, 3], [1, 0, 0, 0]]) {
      const offset = (i + fraction) / (count - 1);
      // The sheet travels to the receiving desk before fading into the handoff.
      frames.push({ offset, opacity, transform: `translateX(${offset * 100}%) translateY(${lift}px) rotate(${angle}deg)`, easing: fraction === 0 ? 'ease-in' : fraction === .88 ? 'ease-out' : 'linear' });
    }
  }
  const animation = sheet.animate(frames, { duration: (count - 1) * 3600, iterations: Infinity });
  const glowFrames = [];
  for (let i = 0; i < count - 1; i++) {
    for (const [fraction, opacity] of [[0, 0], [.82, 0], [.94, .45], [1, 0]]) {
      glowFrames.push({ offset: (i + fraction) / (count - 1), opacity });
    }
  }
  const glow = sheet.animate(glowFrames, { duration: (count - 1) * 3600, iterations: Infinity, pseudoElement: '::after' });
  animation.pause(); glow.pause();
  return { get playState() { return animation.playState; },
    play() { animation.play(); glow.play(); },
    pause() { animation.pause(); glow.pause(); },
    cancel() { animation.cancel(); glow.cancel(); } };
}

export function animateWorkers(steps, signal, sheet) {
  if (!('IntersectionObserver' in window) || !Element.prototype.animate || signal.aborted) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const records = new Map();
  let paper;

  function syncWorker(figure, record, playing) {
    if (!playing) {
      record.motion?.animations.forEach(animation => animation.pause());
      return;
    }
    if (!record.art) {
      const art = record.art = new Image();
      art.src = new URL(`../assets/workflow/motion/${record.stage}.webp`, import.meta.url).href;
      art.decode().then(() => {
        if (signal.aborted) return;
        record.ready = true;
        syncAll();
      }).catch(() => { /* Keep the original illustration if the motion art fails to load. */ });
      return;
    }
    if (!record.ready) return;
    if (!record.motion) {
      record.motion = buildRig(figure, record.art, record.pose);
      record.motion.animations.forEach((animation, index) => {
        animation.currentTime = (record.pose.cycle + index * 397) % record.pose.breath;
      });
    }
    record.motion.animations.forEach(animation => {
      if (animation.playState !== 'running') animation.play();
    });
  }

  function syncAll() {
    if (signal.aborted) return;
    const enabled = !document.hidden && !reduced.matches &&
      !document.documentElement.matches('.fx-off,.fx-paused');
    let any = false;
    for (const [figure, record] of records) {
      const playing = enabled && record.visible;
      syncWorker(figure, record, playing);
      any ||= playing;
    }
    if (sheet && any && steps.children.length > 1) {
      paper ??= paperLoop(sheet, steps.children.length);
      if (paper.playState !== 'running') paper.play();
    } else paper?.pause();
  }

  const observer = new IntersectionObserver(entries => {
    if (signal.aborted) return;
    for (const entry of entries) {
      records.get(entry.target).visible = entry.isIntersecting && entry.intersectionRatio >= .1;
    }
    syncAll();
  }, { threshold: .1 });

  for (const step of steps.children) {
    const stage = step.dataset.stage;
    const pose = poses[stage];
    if (!pose) continue;
    const figure = step.querySelector('.workflow-worker-frame');
    records.set(figure, { stage, pose, visible: false });
    observer.observe(figure);
  }

  const setting = new MutationObserver(syncAll);
  setting.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  reduced.addEventListener('change', syncAll, { signal });
  document.addEventListener('visibilitychange', syncAll, { signal });
  signal.addEventListener('abort', () => {
    observer.disconnect();
    setting.disconnect();
    paper?.cancel();
    for (const [figure, record] of records) {
      if (!record.motion) continue;
      figure.classList.remove('is-animated');
      record.motion.animations.forEach(animation => animation.cancel());
      record.motion.rig.remove();
    }
    records.clear();
  }, { once: true });
}
