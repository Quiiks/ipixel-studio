(() => {
  'use strict';

  const PALETTE = ['#ffffff', '#ff3b3b', '#ff9f1a', '#ffe03b', '#3bd16f', '#00ffd0',
                   '#3bb8ff', '#4f6bff', '#b36bff', '#ff6bc1', '#8a8f9c', '#000000'];
  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // ----- état de l'application (sauvegardé) -----
  const S = {
    sizes: [],
    W: 64, H: 16,                       // format du panneau (64 × 16 par défaut, ACT1033)
    sizeSource: 'manuel',
    mode: 'draw',                       // 'draw' | 'image' | 'gif'
    color: [255, 255, 255],
    tool: 'pen',
    px: new Uint8Array(64 * 16 * 3),    // dessin, RGB
    img: null,                          // HTMLImageElement (mode image)
    gif: null,                          // {frames: ImageBitmap[], ms: number[]} (mode gif)
    gifIdx: 0,                          // frame affichée en mode gif
    playing: true,
    imgSrc: null,                       // data URL de la source (image ou GIF), pour la sauvegarde
    tf: defaultTf(),                    // mise en page (image et GIF)
    rend: defaultRend(),                // rendu : filtre, calage sur pixels, gamma
    slot: 1,                            // emplacement mémoire du panneau (0 = aperçu non gardé)
    last: null,                         // dernier envoi : {W, H, png, at}
    connected: false,
    power: false,
  };
  let cell = 12;
  let drawing = false, drawTool = 'pen', drag = null;
  let saveTimer = null, brightTimer = null, gifTimer = null;

  function defaultTf() {
    return { fit: 'contain', zoom: 1, ox: 0, oy: 0, rot: 0, fh: false, fv: false };
  }

  // filter : 'smooth' (photo, dégradés) ou 'sharp' (pixel art, contours nets)
  function defaultRend() {
    return { filter: 'smooth', snap: false, gamma: 1 };
  }

  const isPic = () => S.mode === 'image' || S.mode === 'gif';
  const hasSource = () => (S.mode === 'gif' ? !!(S.gif && S.gif.frames.length) : !!S.img);

  // ----- pont avec Python -----
  const api = () => window.pywebview.api;
  function ready() {
    return new Promise((res) => {
      if (window.pywebview && window.pywebview.api) return res();
      window.addEventListener('pywebviewready', () => res(), { once: true });
    });
  }

  function toast(msg, kind = 'info', ms = kind === 'err' ? 6000 : 3600) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast show' + (kind === 'ok' ? ' ok' : kind === 'err' ? ' err' : '');
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove('show'), ms);
  }

  function busy(on) {
    document.body.classList.toggle('busy', on);
    $('sendBtn').disabled = on;
    $('connectBtn').disabled = on;
  }

  // ----- conversions -----
  function toB64(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function fromB64(b64) {
    const s = atob(b64);
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  }
  function dataUrlBytes(dataUrl) {
    return fromB64(dataUrl.split(',')[1]);
  }
  function frameToPng(frame) {
    const c = document.createElement('canvas');
    c.width = S.W; c.height = S.H;
    const g = c.getContext('2d');
    const img = g.createImageData(S.W, S.H);
    for (let i = 0, j = 0; i < frame.length; i += 3, j += 4) {
      img.data[j] = frame[i]; img.data[j + 1] = frame[i + 1]; img.data[j + 2] = frame[i + 2]; img.data[j + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }
  const hasDrawing = () => S.px.some((v) => v > 0);

  // ----- format -----
  function fillSizeSelect() {
    const sel = $('sizeSel');
    sel.innerHTML = '';
    for (const [w, h] of S.sizes) {
      const o = document.createElement('option');
      o.value = `${w}x${h}`;
      o.textContent = `${w} × ${h}`;
      sel.appendChild(o);
    }
    sel.value = `${S.W}x${S.H}`;
  }

  function updateSliderRanges() {
    const ox = $('ox'), oy = $('oy');
    ox.min = -S.W; ox.max = S.W;
    oy.min = -S.H; oy.max = S.H;
  }

  function applyDims(w, h, source) {
    S.W = w; S.H = h; S.sizeSource = source;
    if (S.px.length !== w * h * 3) S.px = new Uint8Array(w * h * 3);
    $('sizeSel').value = `${w}x${h}`;
    $('sizeBadge').textContent = source === 'détecté' ? 'Détecté sur le panneau' : 'Choisi à la main';
    $('sizeBadge').className = 'badge' + (source === 'détecté' ? ' ok' : '');
    updateSliderRanges();
    syncImageUI();
    render();
  }

  function onSizePick() {
    const [w, h] = $('sizeSel').value.split('x').map(Number);
    if (w === S.W && h === S.H) return;
    if (hasDrawing() && !confirm('Changer de format effacera ton dessin. Continuer ?')) {
      $('sizeSel').value = `${S.W}x${S.H}`;
      return;
    }
    S.px = new Uint8Array(w * h * 3);
    applyDims(w, h, 'manuel');
  }

  // ----- rendu du panneau -----
  function computeCell() {
    const stage = $('stage');
    const aw = stage.clientWidth - 64, ah = stage.clientHeight - 64;
    return clamp(Math.floor(Math.min(aw / S.W, ah / S.H)), 3, 40);
  }

  function drawLed(frame) {
    const c = $('ledCanvas');
    cell = computeCell();
    c.width = S.W * cell;
    c.height = S.H * cell;
    const g = c.getContext('2d');
    g.fillStyle = '#050508';
    g.fillRect(0, 0, c.width, c.height);
    const r = Math.max(1.1, cell * 0.38);
    for (let y = 0; y < S.H; y++) {
      for (let x = 0; x < S.W; x++) {
        const i = (y * S.W + x) * 3;
        const R = frame[i], G = frame[i + 1], B = frame[i + 2];
        g.fillStyle = (R | G | B) ? `rgb(${R},${G},${B})` : '#15161e';
        g.beginPath();
        g.arc(x * cell + cell / 2, y * cell + cell / 2, r, 0, Math.PI * 2);
        g.fill();
      }
    }
  }

  // Source courante : image fixe (mode image) ou frame du GIF (mode gif)
  function currentSource() {
    if (S.mode === 'gif') return S.gif ? S.gif.frames[S.gifIdx] : null;
    return S.img;
  }

  // Taille du rendu de la source : extension dans le sens du panneau, rotation et zoom compris
  function picScale(sw, sh) {
    const q = (S.tf.rot % 180) !== 0;
    const A = q ? sh : sw, B = q ? sw : sh;     // extension de la source selon x et y du panneau
    let kx, ky;
    if (S.tf.fit === 'stretch') { kx = S.W / A; ky = S.H / B; }
    else {
      const s = S.tf.fit === 'cover' ? Math.max(S.W / A, S.H / B) : Math.min(S.W / A, S.H / B);
      kx = ky = s;
    }
    const sx = q ? ky : kx, sy = q ? kx : ky;   // la rotation échange les axes
    return { sx: sx * S.tf.zoom, sy: sy * S.tf.zoom };
  }

  function renderPicFrame(src) {
    const off = document.createElement('canvas');
    off.width = S.W; off.height = S.H;
    const c = off.getContext('2d');
    c.fillStyle = '#000';
    c.fillRect(0, 0, S.W, S.H);
    if (src) {
      const sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height;
      const { sx, sy } = picScale(sw, sh);
      const smooth = S.rend.filter === 'smooth';
      c.imageSmoothingEnabled = smooth;
      if (smooth) c.imageSmoothingQuality = 'high';
      // calage : décalage arrondi au pixel entier, sinon les bords de pixel art deviennent flous
      const ox = S.rend.snap ? Math.round(S.tf.ox) : S.tf.ox;
      const oy = S.rend.snap ? Math.round(S.tf.oy) : S.tf.oy;
      c.save();
      c.translate(S.W / 2 + ox, S.H / 2 + oy);
      c.rotate(S.tf.rot * Math.PI / 180);
      c.scale((S.tf.fh ? -1 : 1) * sx, (S.tf.fv ? -1 : 1) * sy);
      c.drawImage(src, -sw / 2, -sh / 2);
      c.restore();
    }
    const d = c.getImageData(0, 0, S.W, S.H).data;
    const out = new Uint8Array(S.W * S.H * 3);
    // correction gamma : table précalculée sur 256 niveaux (gamma 1 = inchangé)
    const lut = new Uint8Array(256);
    for (let v = 0; v < 256; v++) lut[v] = Math.round(255 * Math.pow(v / 255, S.rend.gamma));
    for (let i = 0, j = 0; i < d.length; i += 4, j += 3) {
      out[j] = lut[d[i]]; out[j + 1] = lut[d[i + 1]]; out[j + 2] = lut[d[i + 2]];
    }
    return out;
  }

  function currentFrame() {
    return isPic() ? renderPicFrame(currentSource()) : S.px;
  }

  function render(opts = {}) {
    const frame = currentFrame();
    drawLed(frame);
    $('emptyHint').hidden = !(isPic() && !hasSource());
    const gifInfo = S.mode === 'gif' && S.gif ? ` · image ${S.gifIdx + 1}/${S.gif.frames.length}` : '';
    $('stageFoot').textContent =
      `${S.W} × ${S.H} px · ${S.connected ? 'panneau connecté' : 'panneau non connecté'}` +
      (isPic() && hasSource() ? ` · zoom ${Math.round(S.tf.zoom * 100)} % · décalage ${S.tf.ox.toFixed(1)}, ${S.tf.oy.toFixed(1)}` : '') +
      gifInfo;
    $('ledCanvas').classList.toggle('grab', isPic() && hasSource());
    updatePlayback();
    if (opts.save !== false) scheduleSave();
  }

  // ----- lecture du GIF -----
  async function decodeGif(dataUrl) {
    if (typeof ImageDecoder === 'undefined') {
      throw new Error('décodage GIF non disponible dans cette version de WebView2');
    }
    const dec = new ImageDecoder({ data: dataUrlBytes(dataUrl), type: 'image/gif' });
    await dec.completed;
    await dec.tracks.ready;
    const count = dec.tracks.selectedTrack.frameCount;
    const frames = [], ms = [];
    for (let i = 0; i < count; i++) {
      const { image } = await dec.decode({ frameIndex: i });
      ms.push(Math.max(20, Math.round((image.duration || 100000) / 1000)));
      frames.push(await createImageBitmap(image));
      image.close();
    }
    return { frames, ms };
  }

  async function loadGifFromSrc(src) {
    S.gif = await decodeGif(src);
    S.imgSrc = src;
    S.gifIdx = 0;
    S.playing = true;
  }

  function stopGifTimer() {
    clearTimeout(gifTimer);
    gifTimer = null;
  }

  function scheduleGifTick() {
    stopGifTimer();
    if (S.mode !== 'gif' || !S.playing || !S.gif || S.gif.frames.length < 2) return;
    gifTimer = setTimeout(() => {
      S.gifIdx = (S.gifIdx + 1) % S.gif.frames.length;
      render({ save: false });
      scheduleGifTick();
    }, S.gif.ms[S.gifIdx]);
  }

  function updatePlayback() {
    const show = S.mode === 'gif' && S.gif && S.gif.frames.length > 1;
    $('playback').hidden = !show;
    if (!show) return;
    $('gifSeek').max = S.gif.frames.length - 1;
    $('gifSeek').value = S.gifIdx;
    $('gifInfo').textContent = `${S.gifIdx + 1} / ${S.gif.frames.length} · ${S.gif.ms[S.gifIdx]} ms`;
    $('playBtn').textContent = S.playing ? '❚❚' : '▶';
  }

  // ----- interactions : dessin -----
  function cellAt(e) {
    const r = $('ledCanvas').getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left) / r.width * S.W);
    const y = Math.floor((e.clientY - r.top) / r.height * S.H);
    if (x < 0 || y < 0 || x >= S.W || y >= S.H) return null;
    return { x, y };
  }

  function paintAt(x, y, tool) {
    const i = (y * S.W + x) * 3;
    if (tool === 'pen') {
      S.px[i] = S.color[0]; S.px[i + 1] = S.color[1]; S.px[i + 2] = S.color[2];
    } else if (tool === 'erase') {
      S.px[i] = 0; S.px[i + 1] = 0; S.px[i + 2] = 0;
    }
  }

  function fillAt(x0, y0) {
    const W = S.W, H = S.H, px = S.px;
    const i0 = (y0 * W + x0) * 3;
    const tr = px[i0], tg = px[i0 + 1], tb = px[i0 + 2];
    const [nr, ng, nb] = S.color;
    if (tr === nr && tg === ng && tb === nb) return;
    const stack = [[x0, y0]];
    while (stack.length) {
      const [x, y] = stack.pop();
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const i = (y * W + x) * 3;
      if (px[i] !== tr || px[i + 1] !== tg || px[i + 2] !== tb) continue;
      px[i] = nr; px[i + 1] = ng; px[i + 2] = nb;
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
  }

  function setToolUI() {
    document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === S.tool));
  }

  function setColor(rgb) {
    S.color = rgb;
    const hex = '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
    $('colorHex').textContent = hex.toUpperCase();
    $('colorPick').value = hex;
    document.querySelectorAll('.sw').forEach((b) => b.classList.toggle('active', b.dataset.hex === hex));
  }

  function buildPalette() {
    const pal = $('palette');
    pal.innerHTML = '';
    for (const hex of PALETTE) {
      const b = document.createElement('button');
      b.className = 'sw';
      b.dataset.hex = hex;
      b.style.background = hex;
      b.title = hex;
      b.addEventListener('click', () => setColor(hexToRgb(hex)));
      pal.appendChild(b);
    }
  }

  function hexToRgb(hex) {
    return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  }

  // ----- interactions : image et GIF -----
  function startImageDrag(e) {
    if (!hasSource()) return;
    drag = { x: e.clientX, y: e.clientY, ox: S.tf.ox, oy: S.tf.oy };
    $('ledCanvas').classList.add('grabbing');
  }

  function moveImageDrag(e) {
    if (!drag) return;
    const r = $('ledCanvas').getBoundingClientRect();
    S.tf.ox = clamp(drag.ox + (e.clientX - drag.x) / r.width * S.W, -S.W, S.W);
    S.tf.oy = clamp(drag.oy + (e.clientY - drag.y) / r.height * S.H, -S.H, S.H);
    syncImageUI();
    render();
  }

  function syncImageUI() {
    $('zoom').value = Math.round(S.tf.zoom * 100);
    $('zoomVal').textContent = Math.round(S.tf.zoom * 100) + ' %';
    $('ox').value = S.tf.ox;
    $('oxVal').textContent = S.tf.ox.toFixed(1);
    $('oy').value = S.tf.oy;
    $('oyVal').textContent = S.tf.oy.toFixed(1);
    document.querySelectorAll('#fitSeg button').forEach((b) => b.classList.toggle('active', b.dataset.fit === S.tf.fit));
    $('flipH').classList.toggle('on', S.tf.fh);
    $('flipV').classList.toggle('on', S.tf.fv);
    document.querySelectorAll('#filterSeg button').forEach((b) => b.classList.toggle('active', b.dataset.filter === S.rend.filter));
    $('snap').checked = S.rend.snap;
    $('gamma').value = Math.round(S.rend.gamma * 100);
    $('gammaVal').textContent = S.rend.gamma.toFixed(2);
  }

  function loadImageFromSrc(src) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => { S.img = im; S.imgSrc = src; res(); };
      im.onerror = () => rej(new Error('image illisible'));
      im.src = src;
    });
  }

  function readFile(input, onLoad) {
    input.addEventListener('change', () => {
      const f = input.files[0];
      input.value = '';
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => onLoad(rd.result);
      rd.readAsDataURL(f);
    });
  }

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/png,image/jpeg,image/bmp';
  readFile(fileInput, async (src) => {
    busy(true);
    try {
      await loadImageFromSrc(src);
      S.tf = defaultTf();
      setMode('image');
      syncImageUI();
      render();
      toast('Image chargée. Ajuste-la sur le panneau, puis envoie.', 'ok');
    } catch (e) {
      toast('Image illisible.', 'err');
    } finally { busy(false); }
  });

  const gifInput = document.createElement('input');
  gifInput.type = 'file';
  gifInput.accept = 'image/gif';
  readFile(gifInput, async (src) => {
    busy(true);
    try {
      await loadGifFromSrc(src);
      S.tf = defaultTf();
      setMode('gif');
      syncImageUI();
      render();
      toast(`GIF chargé : ${S.gif.frames.length} image(s). Ajuste-le, puis envoie.`, 'ok');
    } catch (e) {
      toast('GIF illisible : ' + e.message, 'err');
    } finally { busy(false); }
  });

  // ----- modes et vues -----
  const MODE_LABEL = { draw: 'Dessin', image: 'Image', gif: 'GIF' };

  function setMode(m) {
    S.mode = m;
    document.querySelectorAll('#modeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
    $('drawTools').hidden = m !== 'draw';
    $('imageTools').hidden = m === 'draw';
    $('loadImg').textContent = m === 'gif' ? 'Choisir un GIF' : 'Choisir une image';
    $('stageInfo').textContent = m === 'draw'
      ? 'Dessin pixel par pixel'
      : (m === 'gif' ? 'Glisse le GIF sur le panneau · molette = zoom' : 'Glisse l\'image sur le panneau · molette = zoom');
    if (m === 'gif' && S.gif && S.playing) scheduleGifTick();
    else stopGifTimer();
    syncImageUI();
    render();
  }

  function showView(name) {
    ['home', 'editor', 'remote', 'clock'].forEach((v) => { $('view-' + v).hidden = v !== name; });
    const crumbSep = $('crumbSep'), crumbCur = $('crumbCurrent');
    crumbSep.hidden = name === 'home';
    crumbCur.hidden = name === 'home';
    crumbCur.textContent = name === 'editor' ? MODE_LABEL[S.mode] : name === 'clock' ? 'Horloge' : 'Télécommande';
    if (name === 'editor') requestAnimationFrame(render);
    if (name === 'home') renderLast();
  }

  function openEditor(mode) {
    showView('editor');
    setMode(mode);
  }

  // ----- dernier envoi -----
  function renderLast() {
    const card = $('lastCard');
    if (!S.last) { card.hidden = true; return; }
    card.hidden = false;
    const img = new Image();
    img.onload = () => {
      const c = $('lastCanvas');
      c.width = S.last.W; c.height = S.last.H;
      c.getContext('2d').drawImage(img, 0, 0);
    };
    img.src = S.last.png;
    const d = new Date(S.last.at);
    const kind = S.last.anim ? ` · animation ${S.last.anim} images` : '';
    $('lastInfo').textContent = `${S.last.W} × ${S.last.H}${kind} · envoyé le ${d.toLocaleDateString('fr-FR')} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
  }

  // ----- connexion -----
  function setConnected(on, name) {
    S.connected = on;
    $('pill').classList.toggle('on', on);
    $('pillText').textContent = on ? (name || 'Connecté') : 'Non connecté';
    $('connectBtn').textContent = on ? 'Déconnecter' : 'Connecter le panneau';
    $('connectBtn').className = on ? 'ghost' : 'primary';
    $('homeHint').textContent = on
      ? 'Panneau connecté. Dessine, place une image ou un GIF, puis envoie.'
      : 'Connecte ton panneau, puis dessine, place une image ou un GIF.';
    document.querySelectorAll('#view-remote button, #view-clock button').forEach((b) => {
      if (b.id !== 'powerBtn') b.disabled = !on;
    });
    $('powerBtn').disabled = !on;
    render({ save: false });
  }

  async function connect() {
    if (S.connected) {
      stopMyClock();
      busy(true);
      try {
        await api().disconnect();
        setConnected(false);
        toast('Panneau déconnecté.');
      } finally { busy(false); refreshLog(); }
      return;
    }
    busy(true);
    toast('Recherche du panneau (8 s)…', 'info', 15000);
    try {
      const r = await api().scan_connect();
      if (!r.ok) { toast('Échec : ' + r.error, 'err'); return; }
      setConnected(true, r.name);
      if (r.size) {
        const [w, h] = r.size;
        if (hasDrawing() && (w !== S.W || h !== S.H)) {
          toast(`Panneau ${w} × ${h} détecté. Ton dessin est gardé : change le format si besoin.`, 'ok');
        } else {
          applyDims(w, h, 'détecté');
          toast(`Panneau détecté : ${w} × ${h}.`, 'ok');
        }
      } else {
        toast('Connecté. Taille non reconnue : choisis le format.', 'ok');
      }
    } finally { busy(false); refreshLog(); }
  }

  // ----- envoi -----
  async function send() {
    if (!S.connected) { toast('Connecte d\'abord le panneau.', 'err'); return; }
    if (isPic() && !hasSource()) { toast(S.mode === 'gif' ? 'Charge un GIF d\'abord.' : 'Charge une image d\'abord.', 'err'); return; }
    stopMyClock();
    busy(true);
    let sendLines = [];
    try {
      if (S.mode === 'gif' && S.gif.frames.length > 1) {
        // toutes les images du GIF, cadrées comme à l'écran, puis envoyées en animation
        const n = S.gif.frames.length;
        const parts = [];
        for (let i = 0; i < n; i++) {
          parts.push(renderPicFrame(S.gif.frames[i]));
        }
        const all = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
        let off = 0;
        for (const p of parts) { all.set(p, off); off += p.length; }
        toast(`Envoi de l'animation (${n} images)…`);
        const r = await api().send_animation(toB64(all), S.gif.ms, S.W, S.H, S.slot);
        if (!r.ok) { toast('Échec : ' + r.error, 'err'); return; }
        sendLines = r.lines || [];
        S.last = { W: S.W, H: S.H, png: frameToPng(parts[0]), at: new Date().toISOString(), anim: n };
      } else {
        const frame = currentFrame();
        toast('Envoi en cours…');
        const r = await api().send_frame(toB64(frame), S.W, S.H, S.slot);
        if (!r.ok) { toast('Échec : ' + r.error, 'err'); return; }
        sendLines = r.lines || [];
        S.last = { W: S.W, H: S.H, png: frameToPng(frame), at: new Date().toISOString() };
      }
      renderLast();
      scheduleSave();
      // « envoyé » = octets acceptés par le Bluetooth, pas forcément compris par le panneau
      const noAck = sendLines.some((l) => l.includes("pas d'accusé"));
      if (noAck) toast('Octets envoyés, mais le panneau n\'a pas répondu (voir journal).', 'err');
      else toast('Envoyé au panneau. Regarde-le !', 'ok');
    } finally { busy(false); refreshLog(); }
  }

  async function savePng() {
    const frame = currentFrame();
    const r = await api().save_png(frameToPng(frame));
    if (r.ok) toast('PNG enregistré.', 'ok');
    else if (r.error !== 'annulé') toast('Échec : ' + r.error, 'err');
  }

  // ----- télécommande -----
  async function togglePower() {
    if (!S.connected) return;
    const target = !S.power;
    if (!target) stopMyClock();
    let r;
    busy(true);
    try { r = await api().power(target); } finally { busy(false); }
    if (!r.ok) { toast('Échec : ' + r.error, 'err'); return; }
    S.power = target;
    $('powerBtn').classList.toggle('on', target);
    $('powerLabel').textContent = target ? 'Panneau allumé' : 'Panneau éteint';
    refreshLog();
  }

  // ----- heure ou date dessinée par l'app, renvoyée quand le texte change -----
  const DIGITS = {
    0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110',
    2: '01110 10001 00001 00010 00100 01000 11111', 3: '11110 00001 00001 01110 00001 00001 11110',
    4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110',
    6: '00110 01000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
    8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00010 01100',
    ':': '0 0 1 0 1 0 0',
    '/': '00001 00001 00010 00100 01000 10000 10000',
  };
  let myClockTimer = null, myClockShown = '', myClockSending = false, myClockMode = 'time';

  function clockText() {
    const d = new Date();
    if (myClockMode === 'date') return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0');
    let h = d.getHours();
    if (!$('clock24').classList.contains('on')) h = h % 12 || 12;
    return String(h).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function clockFrame(text, rgb, W, H) {
    const glyphs = [...text].map((c) => DIGITS[c].split(' '));
    const width = glyphs.reduce((a, g) => a + g[0].length + 1, -1);
    const k = Math.max(1, Math.floor(Math.min(W / width, H / 7)));
    const px = new Uint8Array(W * H * 3);
    let x0 = Math.floor((W - width * k) / 2);
    const y0 = Math.floor((H - 7 * k) / 2);
    for (const g of glyphs) {
      g.forEach((row, y) => [...row].forEach((bit, x) => {
        if (bit !== '1') return;
        for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) {
          const X = x0 + x * k + dx, Y = y0 + y * k + dy;
          if (X >= 0 && Y >= 0 && X < W && Y < H) px.set(rgb, (Y * W + X) * 3);
        }
      }));
      x0 += (g[0].length + 1) * k;
    }
    return px;
  }

  async function sendMyClock() {
    if (myClockSending) return false;
    myClockSending = true;
    try {
      const text = clockText(), color = $('myClockColor').value;
      const frame = clockFrame(text, hexToRgb(color), S.W, S.H);
      // emplacement 0 : affiché mais pas écrit dans la mémoire du panneau
      const r = await api().send_animation(toB64(frame), [1000], S.W, S.H, 0);
      if (!r.ok) { stopMyClock(); toast('Échec : ' + r.error, 'err'); return false; }
      myClockShown = text + color;
      return true;
    } finally { myClockSending = false; refreshLog(); }
  }

  function stopMyClock() {
    clearInterval(myClockTimer);
    myClockTimer = null;
    $('myClockStart').classList.remove('on');
    $('myDateStart').classList.remove('on');
  }

  async function startMyClock(mode) {
    if (!S.connected) { toast('Connecte d\'abord le panneau.', 'err'); return; }
    if (S.W < 25) { toast('Panneau trop étroit pour afficher l\'heure.', 'err'); return; }
    stopMyClock();
    myClockMode = mode;
    document.querySelectorAll('#clockStyles button').forEach((o) => o.classList.remove('on'));
    busy(true);
    let ok;
    try { ok = await sendMyClock(); } finally { busy(false); }
    if (!ok) return;
    $(mode === 'date' ? 'myDateStart' : 'myClockStart').classList.add('on');
    myClockTimer = setInterval(() => {
      if (!S.connected) stopMyClock();
      else if (clockText() + $('myClockColor').value !== myClockShown) sendMyClock();
    }, 1000);
    toast(mode === 'date' ? 'Date affichée.' : 'Heure affichée.', 'ok');
  }

  async function runRemote(fn, okMsg) {
    let r;
    busy(true);
    try { r = await fn(); } finally { busy(false); }
    if (!r.ok) toast('Échec : ' + r.error, 'err');
    else toast(typeof okMsg === 'function' ? okMsg(r) : okMsg, 'ok');
    refreshLog();
  }

  // ----- journal -----
  async function refreshLog() {
    try {
      const lines = await api().get_log();
      const pre = $('journalText');
      pre.textContent = lines.join('\n');
      pre.scrollTop = pre.scrollHeight;
    } catch (e) { /* journal indisponible hors de l'app */ }
  }

  // ----- sauvegarde -----
  function snapshot() {
    return {
      v: 2,
      W: S.W, H: S.H, sizeSource: S.sizeSource,
      mode: S.mode, color: S.color, tool: S.tool,
      px: toB64(S.px),
      tf: S.tf, rend: S.rend, slot: S.slot, imgSrc: S.imgSrc,
      last: S.last,
    };
  }

  function scheduleSave() {
    if (!(window.pywebview && window.pywebview.api)) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      api().save_state(JSON.stringify(snapshot())).catch(() => {});
    }, 400);
  }

  async function restore(text) {
    if (!text) return;
    let s;
    try { s = JSON.parse(text); } catch (e) { return; }
    if (!s || !s.W || !s.H) return;
    S.W = s.W; S.H = s.H;
    S.sizeSource = s.sizeSource || 'manuel';
    S.color = Array.isArray(s.color) ? s.color : [255, 255, 255];
    S.tool = s.tool || 'pen';
    const px = s.px ? fromB64(s.px) : null;
    S.px = (px && px.length === S.W * S.H * 3) ? px : new Uint8Array(S.W * S.H * 3);
    S.tf = Object.assign(defaultTf(), s.tf || {});
    S.rend = Object.assign(defaultRend(), s.rend || {});
    S.slot = Number.isInteger(s.slot) ? s.slot : 1;
    $('memSlot').value = String(S.slot);
    S.last = s.last || null;
    S.mode = ['image', 'gif'].includes(s.mode) ? s.mode : 'draw';
    if (s.imgSrc) {
      try {
        if (S.mode === 'gif') await loadGifFromSrc(s.imgSrc);
        else await loadImageFromSrc(s.imgSrc);
      } catch (e) {
        S.img = null; S.gif = null; S.imgSrc = null;
      }
    }
  }

  // ----- événements -----
  function bindEvents() {
    const led = $('ledCanvas');
    led.addEventListener('pointerdown', (e) => {
      if (isPic()) { led.setPointerCapture(e.pointerId); startImageDrag(e); return; }
      const p = cellAt(e);
      if (!p) return;
      const tool = e.button === 2 ? 'erase' : S.tool;
      if (tool === 'fill') { fillAt(p.x, p.y); render(); return; }
      if (tool === 'pick') {
        const i = (p.y * S.W + p.x) * 3;
        setColor([S.px[i], S.px[i + 1], S.px[i + 2]]);
        S.tool = 'pen'; setToolUI();
        return;
      }
      led.setPointerCapture(e.pointerId);
      drawing = true;
      drawTool = tool;
      paintAt(p.x, p.y, tool);
      render();
    });
    led.addEventListener('pointermove', (e) => {
      if (isPic()) { moveImageDrag(e); return; }
      if (!drawing) return;
      const p = cellAt(e);
      if (!p) return;
      paintAt(p.x, p.y, drawTool);
      render();
    });
    const endDrag = () => {
      drawing = false; drag = null;
      $('ledCanvas').classList.remove('grabbing');
    };
    led.addEventListener('pointerup', endDrag);
    led.addEventListener('pointercancel', endDrag);
    led.addEventListener('contextmenu', (e) => e.preventDefault());
    led.addEventListener('wheel', (e) => {
      if (!isPic() || !hasSource()) return;
      e.preventDefault();
      S.tf.zoom = clamp(S.tf.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08), 0.2, 5);
      syncImageUI(); render();
    }, { passive: false });

    document.querySelectorAll('.crumb[data-go]').forEach((b) => b.addEventListener('click', () => showView('home')));
    document.querySelectorAll('.tile').forEach((t) => t.addEventListener('click', () => {
      const k = t.dataset.tile;
      if (k === 'draw') openEditor('draw');
      else if (k === 'image') { openEditor('image'); if (!S.img) fileInput.click(); }
      else if (k === 'anim') { openEditor('gif'); if (!S.gif) gifInput.click(); }
      else if (k === 'remote') showView('remote');
      else if (k === 'clock') { showView('clock'); if (!S.connected) toast('Connecte d\'abord le panneau.', 'err'); }
      else toast('Bientôt disponible.');
    }));

    // data-style est le code envoyé au panneau (1 à 8), toujours sans date : la date est dessinée par l'app
    let clockBtn = null;
    const sendClock = () => runRemote(
      () => api().show_clock(Number(clockBtn.dataset.style), $('clock24').classList.contains('on'), false),
      `Horloge affichée (${clockBtn.textContent}).`);
    document.querySelectorAll('#clockStyles button').forEach((b) => b.addEventListener('click', () => {
      stopMyClock();
      clockBtn = b;
      document.querySelectorAll('#clockStyles button').forEach((o) => o.classList.toggle('on', o === b));
      sendClock();
    }));
    $('clock24').addEventListener('click', () => {
      $('clock24').classList.toggle('on');
      // « Mon horloge » reprend le format 12/24 h toute seule, à la seconde suivante
      if (clockBtn && !myClockTimer) sendClock();
    });
    $('reopenLast').addEventListener('click', () => openEditor(S.mode));

    document.querySelectorAll('#modeSeg button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
    document.querySelectorAll('.tool').forEach((b) => b.addEventListener('click', () => { S.tool = b.dataset.tool; setToolUI(); scheduleSave(); }));
    $('colorPick').addEventListener('input', (e) => setColor(hexToRgb(e.target.value)));
    $('clearDraw').addEventListener('click', () => {
      if (hasDrawing() && !confirm('Vider le dessin ?')) return;
      S.px.fill(0); render();
    });
    $('sizeSel').addEventListener('change', onSizePick);

    $('loadImg').addEventListener('click', () => (S.mode === 'gif' ? gifInput : fileInput).click());
    document.querySelectorAll('#fitSeg button').forEach((b) => b.addEventListener('click', () => {
      S.tf.fit = b.dataset.fit; S.tf.zoom = 1; S.tf.ox = 0; S.tf.oy = 0;
      syncImageUI(); render();
    }));
    $('zoom').addEventListener('input', (e) => { S.tf.zoom = e.target.value / 100; syncImageUI(); render(); });
    $('ox').addEventListener('input', (e) => { S.tf.ox = parseFloat(e.target.value); syncImageUI(); render(); });
    $('oy').addEventListener('input', (e) => { S.tf.oy = parseFloat(e.target.value); syncImageUI(); render(); });
    document.querySelectorAll('[data-rot]').forEach((b) => b.addEventListener('click', () => {
      S.tf.rot = ((S.tf.rot + parseInt(b.dataset.rot, 10)) % 360 + 360) % 360;
      syncImageUI(); render();
    }));
    $('flipH').addEventListener('click', () => { S.tf.fh = !S.tf.fh; syncImageUI(); render(); });
    $('flipV').addEventListener('click', () => { S.tf.fv = !S.tf.fv; syncImageUI(); render(); });
    $('resetImg').addEventListener('click', () => { S.tf = defaultTf(); syncImageUI(); render(); });
    document.querySelectorAll('#filterSeg button').forEach((b) => b.addEventListener('click', () => {
      S.rend.filter = b.dataset.filter; syncImageUI(); render();
    }));
    $('snap').addEventListener('change', (e) => { S.rend.snap = e.target.checked; syncImageUI(); render(); });
    $('gamma').addEventListener('input', (e) => { S.rend.gamma = e.target.value / 100; syncImageUI(); render(); });

    $('playBtn').addEventListener('click', () => {
      S.playing = !S.playing;
      if (S.playing) scheduleGifTick(); else stopGifTimer();
      updatePlayback();
    });
    $('gifSeek').addEventListener('input', (e) => {
      S.playing = false; stopGifTimer();
      S.gifIdx = parseInt(e.target.value, 10);
      render({ save: false });
    });

    $('memSlot').addEventListener('change', (e) => { S.slot = parseInt(e.target.value, 10); scheduleSave(); });
    $('savePng').addEventListener('click', savePng);
    $('sendBtn').addEventListener('click', send);

    $('powerBtn').addEventListener('click', togglePower);
    $('bright').addEventListener('input', (e) => {
      $('brightVal').textContent = e.target.value + ' %';
      clearTimeout(brightTimer);
      brightTimer = setTimeout(() => { if (S.connected) api().brightness(Number(e.target.value)); }, 350);
    });
    $('myClockStart').addEventListener('click', () => startMyClock('time'));
    $('myDateStart').addEventListener('click', () => startMyClock('date'));
    $('myClockStop').addEventListener('click', () => { stopMyClock(); toast('Affichage arrêté.'); });
    $('rClear').addEventListener('click', () => {
      stopMyClock();
      if (confirm('Vider l\'écran du panneau ?')) runRemote(() => api().clear(), 'Écran vidé.');
    });
    $('rClock').addEventListener('click', () => runRemote(() => api().sync_clock(), 'Horloge synchronisée.'));
    $('rInfo').addEventListener('click', () => runRemote(() => api().hw_info(), (r) => `${(r.lines || []).length} réponse(s) dans le journal.`));
    $('rGatt').addEventListener('click', async () => { await runRemote(() => api().gatt(), 'Diagnostic écrit dans le journal.'); openJournal(true); });

    $('connectBtn').addEventListener('click', connect);
    $('journalBtn').addEventListener('click', () => openJournal($('journal').hidden));
    $('journalClose').addEventListener('click', () => openJournal(false));

    window.addEventListener('resize', () => { if (!$('view-editor').hidden) render({ save: false }); });
    window.addEventListener('pointerup', endDragGlobal);
  }

  function endDragGlobal() {
    drawing = false; drag = null;
    $('ledCanvas').classList.remove('grabbing');
  }

  function openJournal(on) {
    $('journal').hidden = !on;
    if (on) refreshLog();
  }

  // ----- démarrage -----
  async function init() {
    bindEvents();
    buildPalette();
    setColor(S.color);
    setToolUI();
    await ready();
    const data = await api().get_init();
    S.sizes = data.sizes;
    fillSizeSelect();
    await restore(data.state);
    fillSizeSelect();
    updateSliderRanges();
    setColor(S.color);
    setToolUI();
    applyDims(S.W, S.H, S.sizeSource);
    setConnected(!!data.connected, data.name);
    setMode(S.mode);
    renderLast();
    showView('home');
    refreshLog();
  }

  init().catch((e) => toast('Erreur au démarrage : ' + e, 'err'));
})();
