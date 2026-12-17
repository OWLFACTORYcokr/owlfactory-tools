/* ========================================================================
   OWL FACTORY - STL 분할 처리
   - 다중 STL 드래그앤드롭
   - 좌표 용접(weld) 후 연결 요소(덩어리) 분리
   - 파일별 묶음 박스 / 덩어리별 체크박스(기본 체크)
   - 3D 뷰어 클릭 확인
   - 체크된 덩어리를 폴더 지정 저장(Chrome·Edge) 또는 ZIP 대체
   ======================================================================== */
(function () {
  'use strict';

  // 같은 점으로 볼 반올림 자릿수 (소수 3자리 → 0.001mm 단위로 용접)
  const WELD_DECIMALS = 3;

  // 저장소: groups = [{ id, srcName, parts:[{id, name, geometry, triCount, size{x,y,z}, checked}] }]
  let groups = [];
  let groupCounter = 0;
  let partCounter = 0;
  let activePartId = null;

  // ───────────────────────── 3D 뷰어 ─────────────────────────
  let vwScene, vwCamera, vwRenderer, vwControls, vwMesh, vwInited = false;

  function initViewer() {
    const container = document.getElementById('viewer-container');
    vwScene = new THREE.Scene();
    const w = container.clientWidth || 900;
    const h = container.clientHeight || 440;
    vwCamera = new THREE.PerspectiveCamera(45, w / h, 0.1, 1000000);
    vwRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    vwRenderer.setSize(w, h);
    vwRenderer.setPixelRatio(window.devicePixelRatio);
    container.appendChild(vwRenderer.domElement);
    vwScene.add(new THREE.AmbientLight(0xffffff, 0.65));
    const dir = new THREE.DirectionalLight(0xffffff, 0.9);
    dir.position.set(1, 1, 1);
    vwScene.add(dir);
    const dir2 = new THREE.DirectionalLight(0x88aaff, 0.35);
    dir2.position.set(-1, -0.5, -1);
    vwScene.add(dir2);
    vwControls = new THREE.OrbitControls(vwCamera, vwRenderer.domElement);
    vwControls.enableDamping = true;
    (function animate() {
      if (!vwRenderer) return;
      requestAnimationFrame(animate);
      vwControls.update();
      vwRenderer.render(vwScene, vwCamera);
    })();
    window.addEventListener('resize', () => {
      if (!vwRenderer) return;
      const c = document.getElementById('viewer-container');
      if (c.clientWidth && c.clientHeight) {
        vwCamera.aspect = c.clientWidth / c.clientHeight;
        vwCamera.updateProjectionMatrix();
        vwRenderer.setSize(c.clientWidth, c.clientHeight);
      }
    });
    vwInited = true;
  }

  function showPart(partId) {
    let target = null;
    groups.forEach(g => g.parts.forEach(p => { if (p.id === partId) target = p; }));
    if (!target) return;

    const box = document.getElementById('viewer-box');
    box.style.display = 'block';
    if (!vwInited) initViewer();

    const c = document.getElementById('viewer-container');
    if (c.clientWidth && c.clientHeight) {
      vwCamera.aspect = c.clientWidth / c.clientHeight;
      vwCamera.updateProjectionMatrix();
      vwRenderer.setSize(c.clientWidth, c.clientHeight);
    }

    if (vwMesh) { vwScene.remove(vwMesh); vwMesh = null; }
    const geo = target.geometry.clone();
    geo.computeBoundingBox();
    const size = new THREE.Vector3(), center = new THREE.Vector3();
    geo.boundingBox.getSize(size);
    geo.boundingBox.getCenter(center);
    vwMesh = new THREE.Mesh(geo, new THREE.MeshPhongMaterial({ color: 0x9db4d6, shininess: 45 }));
    vwMesh.position.set(-center.x, -center.y, -center.z);
    vwScene.add(vwMesh);
    const maxDim = Math.max(size.x, size.y, size.z) || 50;
    vwCamera.position.set(maxDim * 1.8, maxDim * 1.8, maxDim * 1.8);
    vwCamera.lookAt(0, 0, 0);
    document.getElementById('viewer-label').innerText =
      `${target.name}  (${size.x.toFixed(0)}×${size.y.toFixed(0)}×${size.z.toFixed(0)}mm)`;

    activePartId = partId;
    refreshActiveHighlight();
  }

  function refreshActiveHighlight() {
    document.querySelectorAll('.part-row').forEach(row => {
      row.classList.toggle('active', +row.dataset.part === activePartId);
    });
  }

  // ───────────────── 좌표 용접 + 연결 요소(덩어리) 분리 ─────────────────
  // 입력: THREE.BufferGeometry (STLLoader 결과, non-indexed)
  // 출력: 덩어리별 THREE.BufferGeometry 배열
  function splitIntoComponents(geometry) {
    const pos = geometry.attributes.position.array;
    const triCount = pos.length / 9;

    // 1) 꼭짓점 용접: 반올림한 좌표를 키로 고유 정점 인덱스 부여
    const keyToIndex = new Map();
    const uniqueVerts = [];           // [x,y,z, x,y,z, ...]
    const triVerts = new Int32Array(triCount * 3); // 각 삼각형의 3개 정점 인덱스
    const f = Math.pow(10, WELD_DECIMALS);
    const roundKey = (x, y, z) =>
      Math.round(x * f) + '_' + Math.round(y * f) + '_' + Math.round(z * f);

    for (let t = 0; t < triCount; t++) {
      for (let k = 0; k < 3; k++) {
        const o = t * 9 + k * 3;
        const x = pos[o], y = pos[o + 1], z = pos[o + 2];
        const key = roundKey(x, y, z);
        let vi = keyToIndex.get(key);
        if (vi === undefined) {
          vi = uniqueVerts.length / 3;
          keyToIndex.set(key, vi);
          uniqueVerts.push(x, y, z);
        }
        triVerts[t * 3 + k] = vi;
      }
    }

    // 2) Union-Find 로 정점들을 덩어리로 묶기
    const vCount = uniqueVerts.length / 3;
    const parent = new Int32Array(vCount);
    for (let i = 0; i < vCount; i++) parent[i] = i;
    function find(a) { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; }
    function union(a, b) { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; }

    for (let t = 0; t < triCount; t++) {
      const a = triVerts[t * 3], b = triVerts[t * 3 + 1], c = triVerts[t * 3 + 2];
      union(a, b); union(b, c);
    }

    // 3) 삼각형을 루트별로 그룹핑
    const rootToTris = new Map();
    for (let t = 0; t < triCount; t++) {
      const root = find(triVerts[t * 3]);
      let arr = rootToTris.get(root);
      if (!arr) { arr = []; rootToTris.set(root, arr); }
      arr.push(t);
    }

    // 4) 각 그룹을 원본 좌표로 BufferGeometry 재구성 (용접은 분류용, 좌표는 원본 유지)
    const comps = [];
    for (const [, tris] of rootToTris) {
      const arr = new Float32Array(tris.length * 9);
      let w = 0;
      for (let i = 0; i < tris.length; i++) {
        const src = tris[i] * 9;
        for (let j = 0; j < 9; j++) arr[w++] = pos[src + j];
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      g.computeVertexNormals();
      comps.push({ geometry: g, triCount: tris.length });
    }

    // 큰 덩어리부터 정렬 (삼각형 수 기준)
    comps.sort((a, b) => b.triCount - a.triCount);
    return comps;
  }

  function geomSize(geometry) {
    geometry.computeBoundingBox();
    const s = new THREE.Vector3();
    geometry.boundingBox.getSize(s);
    return { x: s.x, y: s.y, z: s.z };
  }

  // ───────────────────────── 렌더링 ─────────────────────────
  function render() {
    const wrap = document.getElementById('groups');
    wrap.innerHTML = '';

    groups.forEach(g => {
      const box = document.createElement('div');
      box.className = 'group-box';

      const partsHtml = g.parts.map(p => `
        <div class="part-row" data-part="${p.id}">
          <input type="checkbox" class="part-chk" data-part="${p.id}" ${p.checked ? 'checked' : ''}>
          <span class="part-name" data-view="${p.id}">${p.name}.stl <span class="vtag">▶ 형상 보기</span></span>
          <span class="part-meta">${p.size.x.toFixed(0)}×${p.size.y.toFixed(0)}×${p.size.z.toFixed(0)}mm · ${p.triCount.toLocaleString()} tri</span>
          <button class="part-view-btn" data-view="${p.id}">3D 보기</button>
        </div>
      `).join('');

      const allChecked = g.parts.length > 0 && g.parts.every(p => p.checked);
      // 덩어리 목록 맨 위 첫 줄: 전체선택
      const selectAllRow = `
        <div class="part-row select-all-row">
          <input type="checkbox" class="part-chk group-all-chk" data-group="${g.id}" ${allChecked ? 'checked' : ''}>
          <span class="part-name select-all-label">전체 선택</span>
          <span class="part-meta"></span>
          <span></span>
        </div>`;
      box.innerHTML = `
        <div class="group-head">
          <span class="gname" title="${g.srcName}">${g.srcName}</span>
          <span class="gcount">${g.parts.length}개 덩어리</span>
          <button class="gdel" data-delgroup="${g.id}">삭제</button>
        </div>
        <div class="group-body">${selectAllRow}${partsHtml}</div>
      `;
      wrap.appendChild(box);
    });

    // 이벤트 바인딩
    wrap.querySelectorAll('[data-view]').forEach(el => {
      el.onclick = () => showPart(+el.dataset.view);
    });
    wrap.querySelectorAll('.part-chk').forEach(chk => {
      chk.onchange = () => {
        const id = +chk.dataset.part;
        groups.forEach(g => g.parts.forEach(p => { if (p.id === id) p.checked = chk.checked; }));
        syncGroupAllChk();
        updateCounts();
      };
    });
    // 묶음별 전체 선택/해제
    wrap.querySelectorAll('.group-all-chk').forEach(chk => {
      chk.onchange = () => {
        const gid = +chk.dataset.group;
        const g = groups.find(x => x.id === gid);
        if (g) g.parts.forEach(p => { p.checked = chk.checked; });
        // 해당 묶음의 개별 체크박스도 즉시 반영
        wrap.querySelectorAll(`.part-chk`).forEach(pc => {
          const pid = +pc.dataset.part;
          if (g && g.parts.some(p => p.id === pid)) pc.checked = chk.checked;
        });
        updateCounts();
      };
    });
    wrap.querySelectorAll('[data-delgroup]').forEach(btn => {
      btn.onclick = () => {
        const gid = +btn.dataset.delgroup;
        groups = groups.filter(g => g.id !== gid);
        if (groups.length === 0) {
          document.getElementById('viewer-box').style.display = 'none';
          if (vwInited && vwMesh) { vwScene.remove(vwMesh); vwMesh = null; }
        }
        render();
        updateCounts();
      };
    });

    refreshActiveHighlight();
    document.getElementById('action-panel').classList.toggle('hidden', groups.length === 0);
    updateCounts();
  }

  // 각 묶음의 "전체" 체크박스를, 그 묶음 덩어리들의 상태에 맞춰 갱신
  function syncGroupAllChk() {
    document.querySelectorAll('.group-all-chk').forEach(chk => {
      const gid = +chk.dataset.group;
      const g = groups.find(x => x.id === gid);
      if (g) chk.checked = g.parts.length > 0 && g.parts.every(p => p.checked);
    });
  }

  function updateCounts() {
    let total = 0, sel = 0;
    groups.forEach(g => g.parts.forEach(p => { total++; if (p.checked) sel++; }));
    document.getElementById('all-count').innerText = total;
    document.getElementById('sel-count').innerText = sel;
    document.getElementById('download-btn').disabled = (sel === 0);
  }

  // ───────────────────────── 파일 처리 ─────────────────────────
  function baseName(fileName) {
    return fileName.replace(/\.stl$/i, '');
  }

  function processFile(file) {
    return new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = e => {
        let comps;
        try {
          const geometry = new THREE.STLLoader().parse(e.target.result);
          comps = splitIntoComponents(geometry);
        } catch (err) {
          alert(`[분석 실패] ${file.name}\n파일을 읽는 중 오류가 발생했습니다.`);
          resolve();
          return;
        }
        if (!comps || comps.length === 0) { resolve(); return; }

        const base = baseName(file.name);
        const gid = groupCounter++;
        const parts = comps.map((c, i) => ({
          id: partCounter++,
          // 덩어리가 1개면 원래 이름 유지, 여러 개면 _1,_2… 부여
          name: comps.length === 1 ? base : `${base}_${i + 1}`,
          geometry: c.geometry,
          triCount: c.triCount,
          size: geomSize(c.geometry),
          checked: true, // 기본 체크
        }));
        groups.push({ id: gid, srcName: file.name, parts });
        resolve();
      };
      reader.onerror = () => { resolve(); };
      reader.readAsArrayBuffer(file);
    });
  }

  async function handleFiles(fileList) {
    const arr = Array.from(fileList).filter(f => f.name.toLowerCase().endsWith('.stl'));
    if (arr.length === 0) return;
    const status = document.getElementById('split-status');
    status.innerText = `분석 중... (${arr.length}개 파일)`;

    for (let i = 0; i < arr.length; i++) {
      status.innerText = `분석 중... (${i + 1}/${arr.length}) ${arr[i].name}`;
      // UI가 멈추지 않도록 한 틱 양보
      await new Promise(r => setTimeout(r, 0));
      await processFile(arr[i]);
      render();
    }

    let totalParts = 0;
    groups.forEach(g => totalParts += g.parts.length);
    status.innerText = `완료 · 파일 ${groups.length}종 / 덩어리 ${totalParts}개`;
  }

  // ───────────────────────── STL 바이너리 내보내기 ─────────────────────────
  // THREE.BufferGeometry(position, non-indexed) → 바이너리 STL ArrayBuffer
  function geometryToBinarySTL(geometry) {
    const pos = geometry.attributes.position.array;
    const triCount = pos.length / 9;
    const bufSize = 84 + triCount * 50;
    const buffer = new ArrayBuffer(bufSize);
    const dv = new DataView(buffer);

    // 80바이트 헤더(비움) + 삼각형 개수(uint32 LE)
    let offset = 80;
    dv.setUint32(offset, triCount, true); offset += 4;

    const nx = new THREE.Vector3(), ax = new THREE.Vector3(),
          bx = new THREE.Vector3(), cx = new THREE.Vector3(),
          ab = new THREE.Vector3(), ac = new THREE.Vector3();

    for (let t = 0; t < triCount; t++) {
      const o = t * 9;
      ax.set(pos[o],   pos[o+1], pos[o+2]);
      bx.set(pos[o+3], pos[o+4], pos[o+5]);
      cx.set(pos[o+6], pos[o+7], pos[o+8]);
      ab.subVectors(bx, ax);
      ac.subVectors(cx, ax);
      nx.crossVectors(ab, ac).normalize();

      dv.setFloat32(offset, nx.x, true); offset += 4;
      dv.setFloat32(offset, nx.y, true); offset += 4;
      dv.setFloat32(offset, nx.z, true); offset += 4;
      for (const v of [ax, bx, cx]) {
        dv.setFloat32(offset, v.x, true); offset += 4;
        dv.setFloat32(offset, v.y, true); offset += 4;
        dv.setFloat32(offset, v.z, true); offset += 4;
      }
      dv.setUint16(offset, 0, true); offset += 2; // attribute byte count
    }
    return buffer;
  }

  function collectChecked() {
    const out = [];
    const nameUse = new Map(); // 이름 중복 방지
    groups.forEach(g => g.parts.forEach(p => {
      if (!p.checked) return;
      let fname = p.name + '.stl';
      if (nameUse.has(fname)) {
        const n = nameUse.get(fname) + 1;
        nameUse.set(fname, n);
        fname = `${p.name}(${n}).stl`;
      } else {
        nameUse.set(fname, 1);
      }
      out.push({ fileName: fname, buffer: geometryToBinarySTL(p.geometry) });
    }));
    return out;
  }

  // ───────────────────────── 저장 ─────────────────────────
  async function downloadChecked() {
    const items = collectChecked();
    if (items.length === 0) { alert('저장할 덩어리를 선택해주세요.'); return; }

    // 1순위: File System Access API (폴더 지정 저장) — Chrome/Edge
    if (window.showDirectoryPicker) {
      try {
        const dir = await window.showDirectoryPicker();
        for (const it of items) {
          const fh = await dir.getFileHandle(it.fileName, { create: true });
          const ws = await fh.createWritable();
          await ws.write(it.buffer);
          await ws.close();
        }
        document.getElementById('split-status').innerText =
          `저장 완료 · ${items.length}개 파일을 지정 폴더에 저장했습니다.`;
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return; // 사용자가 폴더 선택 취소
        // 그 외 오류 → ZIP 대체로 진행
      }
    }

    // 2순위: ZIP 묶음 다운로드 (그 외 브라우저)
    try {
      const zip = new JSZip();
      items.forEach(it => zip.file(it.fileName, it.buffer));
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const d = new Date();
      const stamp = `${String(d.getFullYear()).slice(2)}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`;
      a.href = url;
      a.download = `OWL_STL_분할_${stamp}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      document.getElementById('split-status').innerText =
        `저장 완료 · ${items.length}개 파일을 ZIP으로 저장했습니다.`;
    } catch (err) {
      alert('저장 중 오류가 발생했습니다.');
    }
  }

  // ───────────────────────── 이벤트 연결 ─────────────────────────
  const dz = document.getElementById('drop-zone');
  const fi = document.getElementById('file-input');
  dz.onclick = () => fi.click();
  fi.onchange = e => { handleFiles(e.target.files); fi.value = ''; };

  dz.addEventListener('dragover',  e => { e.preventDefault(); e.stopPropagation(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', e => { e.preventDefault(); e.stopPropagation(); dz.classList.remove('dragover'); });
  dz.addEventListener('drop', e => {
    e.preventDefault(); e.stopPropagation(); dz.classList.remove('dragover');
    if (e.dataTransfer && e.dataTransfer.files) handleFiles(e.dataTransfer.files);
  });
  // 페이지 밖으로 드롭 시 브라우저가 파일 여는 것 방지
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());

  document.getElementById('download-btn').onclick = downloadChecked;

})();
