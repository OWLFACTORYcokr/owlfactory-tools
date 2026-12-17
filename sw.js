/* OWL FACTORY 제작 도구 - 서비스 워커
   설치(PWA) 요건 충족 + 오프라인 캐시.
   파일을 수정해 올릴 때는 아래 CACHE 버전 숫자만 올리면
   사용자 기기에서 새 버전을 자동으로 받습니다. (예: v1 -> v2) */
const CACHE = 'owl-tools-v3';

// 앱 핵심 파일 (오프라인에서도 열리도록 미리 저장)
const CORE = [
  '/owlfactory-tools/',
  '/owlfactory-tools/index.html',
  '/owlfactory-tools/split.js',
  '/owlfactory-tools/mold.html',
  '/owlfactory-tools/manifest.json',
  '/owlfactory-tools/assets/icon-192.png',
  '/owlfactory-tools/assets/icon-512.png',
];

// 설치: 핵심 파일 캐시
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(CORE)).catch(() => {})
  );
  self.skipWaiting();
});

// 활성화: 옛 캐시 정리
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// 요청 처리:
//  - 페이지 이동(navigate)은 네트워크 우선 → 실패 시 캐시된 index.html
//  - 그 외(스크립트/이미지)는 캐시 우선 → 없으면 네트워크로 받아 저장
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).catch(() => caches.match('/owlfactory-tools/index.html'))
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(hit => {
      if (hit) return hit;
      return fetch(req).then(res => {
        // CDN 등 외부 리소스는 캐시 생략, 같은 출처만 저장
        try {
          const url = new URL(req.url);
          if (url.origin === self.location.origin) {
            const copy = res.clone();
            caches.open(CACHE).then(c => c.put(req, copy));
          }
        } catch (_) {}
        return res;
      }).catch(() => hit);
    })
  );
});
