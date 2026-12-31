// Realidade Aumentada "Modo Mesa Livre" 100% no navegador (sem ARCore / sem app externo).
// Usa câmera traseira (getUserMedia) + giroscópio (DeviceOrientation) + Three.js com
// plano de mesa em perspectiva, retículo 3D para posicionar e sombra real projetada (ShadowMaterial).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const DEG = Math.PI / 180;
const ZEE = new THREE.Vector3(0, 0, 1);
const EULER = new THREE.Euler();
const Q0 = new THREE.Quaternion();
const Q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -PI/2 em X (câmera traseira)

function orientToQuaternion(target, alpha, beta, gamma, orient) {
  EULER.set(beta, alpha, -gamma, 'YXZ');
  target.setFromEuler(EULER);
  target.multiply(Q1);
  target.multiply(Q0.setFromAxisAngle(ZEE, -orient));
}

function contactShadow(radius) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 8, 64, 64, 64);
  grd.addColorStop(0, 'rgba(0,0,0,0.48)');
  grd.addColorStop(0.55, 'rgba(0,0,0,0.20)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(radius * 2.5, radius * 2.5),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.001;
  mesh.renderOrder = -1;
  return mesh;
}

function createReticle(radius) {
  const grp = new THREE.Group();
  const gold = new THREE.MeshBasicMaterial({ color: 0xe6cfa8, transparent: true, opacity: 0.92, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(radius * 0.92, radius, 64).rotateX(-Math.PI / 2), gold);
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.009, 24).rotateX(-Math.PI / 2), gold);
  const fill = new THREE.Mesh(
    new THREE.CircleGeometry(radius, 64).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xe6cfa8, transparent: true, opacity: 0.14, depthWrite: false })
  );
  grp.add(fill, ring, dot);
  grp.position.y = 0.002;
  return grp;
}

function buildOverlay(name) {
  const el = document.createElement('div');
  el.className = 'gar';
  el.innerHTML = `
    <video class="gar-video" autoplay playsinline muted></video>
    <div class="gar-stage"></div>
    <div class="gar-top">
      <button type="button" class="gar-btn gar-close" aria-label="Fechar câmera">✕</button>
      <p class="gar-title"></p>
      <div class="gar-actions">
        <button type="button" class="gar-pill gar-reset" hidden>1:1</button>
        <button type="button" class="gar-pill gar-recenter" hidden>Reposicionar</button>
      </div>
    </div>
    <div class="gar-bottom">
      <p class="gar-hint">Carregando prato em 3D…</p>
    </div>
  `;
  el.querySelector('.gar-title').textContent = name;
  return el;
}

export async function startGyroAR({ modelUrl, name, onEnd }) {
  // Pede permissão de giroscópio no iOS (precisa ser síncrono no gesto do usuário se existir)
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    try { await DeviceOrientationEvent.requestPermission(); } catch { /* segue sem giroscópio */ }
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    throw Object.assign(new Error('Navegador sem suporte a câmera'), { code: 'NO_CAMERA' });
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });

  const overlay = buildOverlay(name);
  document.body.append(overlay);
  const $ = (s) => overlay.querySelector(s);

  const video = $('.gar-video');
  video.srcObject = stream;
  video.play().catch(() => {});

  const stage = $('.gar-stage');
  const hint = $('.gar-hint');
  const recenterBtn = $('.gar-recenter');
  const resetBtn = $('.gar-reset');

  // Cena Three.js com fundo transparente sobre o vídeo
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  stage.append(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(56, innerWidth / innerHeight, 0.02, 20);
  // Altura natural de quem segura o celular sentado à mesa (~42 cm acima do tampo)
  const CAM_HEIGHT = 0.42;
  camera.position.set(0, CAM_HEIGHT, 0);

  // Iluminação realista de ambiente + luz principal com sombra real
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.add(new THREE.HemisphereLight(0xfff6ea, 0x3b2c20, 0.65));

  const sun = new THREE.DirectionalLight(0xfffaf2, 1.45);
  sun.position.set(0.35, 1.1, 0.28);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 0.1;
  sun.shadow.camera.far = 3.0;
  sun.shadow.camera.left = -0.6;
  sun.shadow.camera.right = 0.6;
  sun.shadow.camera.top = 0.6;
  sun.shadow.camera.bottom = -0.6;
  sun.shadow.bias = -0.0005;
  sun.shadow.radius = 4;
  scene.add(sun);

  // Plano invisível da mesa (y = 0) que recebe a sombra real do prato
  const tablePlaneGeo = new THREE.PlaneGeometry(8, 8);
  tablePlaneGeo.rotateX(-Math.PI / 2);
  const shadowCatcher = new THREE.Mesh(
    tablePlaneGeo,
    new THREE.ShadowMaterial({ opacity: 0.42 })
  );
  shadowCatcher.receiveShadow = true;
  scene.add(shadowCatcher);

  // Plano matemático para raycast (y = 0)
  const mathPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const raycaster = new THREE.Raycaster();
  const hitPoint = new THREE.Vector3();

  // Estado do giroscópio
  let hasGyro = false;
  let baseYaw = null;
  const rawQuat = new THREE.Quaternion();
  const targetQuat = new THREE.Quaternion();
  const yawFixQuat = new THREE.Quaternion();
  const smoothQuat = new THREE.Quaternion();
  const upAxis = new THREE.Vector3(0, 1, 0);
  const fwd = new THREE.Vector3();

  // Orientação padrão (caso não tenha giroscópio, ex.: notebook) olhando para a mesa
  camera.lookAt(0, 0, -0.45);
  smoothQuat.copy(camera.quaternion);
  targetQuat.copy(camera.quaternion);

  function calibrateYaw() {
    if (!hasGyro) return;
    fwd.set(0, 0, -1).applyQuaternion(rawQuat);
    const currentYaw = Math.atan2(fwd.x, fwd.z);
    // Queremos que a direção atual aponte para -Z (yaw = PI)
    baseYaw = Math.PI - currentYaw;
    yawFixQuat.setFromAxisAngle(upAxis, baseYaw);
  }

  function onOrient(ev) {
    if (ev.beta == null || ev.gamma == null) return;
    const alpha = (ev.alpha || 0) * DEG;
    const beta = ev.beta * DEG;
    const gamma = ev.gamma * DEG;
    const screenOrient = ((screen.orientation?.angle ?? window.orientation ?? 0) || 0) * DEG;
    orientToQuaternion(rawQuat, alpha, beta, gamma, screenOrient);
    if (!hasGyro) {
      hasGyro = true;
      calibrateYaw();
      targetQuat.copy(yawFixQuat).multiply(rawQuat);
      smoothQuat.copy(targetQuat);
    } else {
      targetQuat.copy(yawFixQuat).multiply(rawQuat);
    }
  }
  addEventListener('deviceorientation', onOrient, true);

  // Carrega o modelo 3D
  let dish = null;
  let reticle = null;
  let state = 'loading'; // loading -> aim -> placed
  let dropT = 1;
  let dishScale = 1;
  const dishPos = new THREE.Vector3(0, 0, -0.45);

  const gltf = await new GLTFLoader().loadAsync(modelUrl);
  const model = gltf.scene;
  const aniso = renderer.capabilities.getMaxAnisotropy();
  model.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      for (const m of [].concat(o.material)) {
        if (m.map) { m.map.anisotropy = aniso; m.map.needsUpdate = true; }
      }
    }
  });

  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  model.position.set(-center.x, -box.min.y, -center.z);
  const radius = Math.max(size.x, size.z) / 2 || 0.08;

  dish = new THREE.Group();
  dish.add(contactShadow(radius), model);
  dish.visible = false;
  scene.add(dish);

  reticle = createReticle(radius * 1.15);
  reticle.visible = false;
  scene.add(reticle);

  // Spawna automaticamente em cima da mesa assim que o modelo carrega (sem exigir toque)
  const initialPt = new THREE.Vector3(0, 0, -0.45);
  getTablePoint(0, 0, initialPt);
  placeDishAt(initialPt);

  function getTablePoint(ndcX, ndcY, out) {
    raycaster.setFromCamera({ x: ndcX, y: ndcY }, camera);
    const ok = raycaster.ray.intersectPlane(mathPlane, out);
    if (!ok) return false;
    // Limita distância para manter o prato sempre numa faixa natural de mesa (20 cm a 1,6 m)
    const dist = Math.hypot(out.x, out.z);
    if (dist > 1.6 || dist < 0.18) {
      const clamped = Math.min(1.6, Math.max(0.28, dist));
      const ang = Math.atan2(out.x, out.z);
      out.set(Math.sin(ang) * clamped, 0, Math.cos(ang) * clamped);
    }
    return true;
  }

  function placeDishAt(pt) {
    dishPos.copy(pt);
    dish.position.set(dishPos.x, 0, dishPos.z);
    dish.visible = true;
    reticle.visible = false;
    dropT = 0;
    state = 'placed';
    recenterBtn.hidden = false;
    resetBtn.hidden = false;
    hint.textContent = 'Arraste para mover na mesa · use 2 dedos para girar ou ajustar tamanho';
  }

  // Interação por toque / mouse no canvas
  const pointers = new Map();
  let dragOffset = new THREE.Vector3();
  let pinchStartDist = 0;
  let pinchStartScale = 1;
  let twistStartAngle = 0;
  let twistStartRot = 0;
  let moved = false;
  let downPos = { x: 0, y: 0 };

  const canvas = renderer.domElement;
  canvas.style.touchAction = 'none';

  function toNdc(clientX, clientY) {
    return {
      x: (clientX / innerWidth) * 2 - 1,
      y: -(clientY / innerHeight) * 2 + 1,
    };
  }

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      moved = false;
      downPos = { x: e.clientX, y: e.clientY };
      if (state === 'placed') {
        const ndc = toNdc(e.clientX, e.clientY);
        if (getTablePoint(ndc.x, ndc.y, hitPoint)) {
          dragOffset.copy(dishPos).sub(hitPoint);
        }
      }
    } else if (pointers.size === 2 && state === 'placed') {
      const [p1, p2] = [...pointers.values()];
      pinchStartDist = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
      pinchStartScale = dishScale;
      twistStartAngle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      twistStartRot = dish.rotation.y;
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 8) moved = true;
      if (state === 'placed' && moved) {
        const ndc = toNdc(e.clientX, e.clientY);
        if (getTablePoint(ndc.x, ndc.y, hitPoint)) {
          dishPos.copy(hitPoint).add(dragOffset);
          // Mantém dentro de um raio razoável
          const d = Math.hypot(dishPos.x, dishPos.z);
          if (d > 1.6) dishPos.multiplyScalar(1.6 / d);
          dish.position.set(dishPos.x, 0, dishPos.z);
        }
      }
    } else if (pointers.size === 2 && state === 'placed') {
      moved = true;
      const [p1, p2] = [...pointers.values()];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      dishScale = Math.min(2.4, Math.max(0.5, pinchStartScale * (dist / pinchStartDist)));
      dish.scale.setScalar(dishScale);

      const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      dish.rotation.y = twistStartRot - (angle - twistStartAngle) * 1.4;
    }
  });

  function onPointerUp(e) {
    const wasSingle = pointers.size === 1;
    pointers.delete(e.pointerId);
    if (wasSingle && !moved && state === 'aim') {
      // Coloca o prato onde está o retículo
      placeDishAt(reticle.position);
    }
  }
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);

  recenterBtn.onclick = () => {
    calibrateYaw();
    if (hasGyro) {
      targetQuat.copy(yawFixQuat).multiply(rawQuat);
      smoothQuat.copy(targetQuat);
    }
    dish.visible = false;
    reticle.visible = true;
    state = 'aim';
    recenterBtn.hidden = true;
    resetBtn.hidden = true;
    hint.textContent = 'Aponte para a mesa e toque na tela para colocar o prato';
  };

  resetBtn.onclick = () => {
    dishScale = 1;
    dish.scale.setScalar(1);
    dish.rotation.y = 0;
  };

  function onResize() {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  }
  addEventListener('resize', onResize);

  let rafId = 0;
  let closed = false;
  let lastTime = performance.now();

  function tick(now) {
    if (closed) return;
    rafId = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    // Suaviza orientação do giroscópio para eliminar tremor
    smoothQuat.slerp(targetQuat, Math.min(1, dt * 14));
    camera.quaternion.copy(smoothQuat);

    if (state === 'aim' && reticle) {
      if (getTablePoint(0, 0, hitPoint)) {
        reticle.position.lerp(hitPoint, Math.min(1, dt * 16));
      } else {
        // Se o celular estiver apontando para cima, deixa o retículo à frente
        fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
        fwd.y = 0;
        if (fwd.lengthSq() > 0.001) fwd.normalize();
        else fwd.set(0, 0, -1);
        reticle.position.lerp(fwd.multiplyScalar(0.55), Math.min(1, dt * 10));
      }
      reticle.position.y = 0.002;
    }

    if (state === 'placed' && dish && dropT < 1) {
      dropT = Math.min(1, dropT + dt * 4.2);
      const ease = 1 - Math.pow(1 - dropT, 3);
      dish.position.y = (1 - ease) * 0.09;
      dish.scale.setScalar(dishScale * (0.85 + 0.15 * ease));
    }

    // Atualiza posição do foco da sombra para acompanhar o prato
    if (dish && dish.visible) {
      sun.target.position.copy(dish.position);
      sun.position.set(dish.position.x + 0.35, 1.1, dish.position.z + 0.28);
      sun.target.updateMatrixWorld();
    }

    renderer.render(scene, camera);
  }
  rafId = requestAnimationFrame(tick);

  function close() {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(rafId);
    removeEventListener('deviceorientation', onOrient, true);
    removeEventListener('resize', onResize);
    stream.getTracks().forEach((t) => t.stop());
    renderer.dispose();
    pmrem.dispose();
    overlay.remove();
    onEnd?.();
  }

  $('.gar-close').onclick = close;
}
