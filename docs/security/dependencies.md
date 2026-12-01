# 백엔드 의존성 점검과 교체 계획

## 점검 방법

- 설정: `backend/deny.toml` (cargo-deny). 알려진 취약점(RustSec), 관리 중단 크레이트, 라이선스, 출처(crates.io 만)를 봅니다.
- CI: `.github/workflows/ci.yml` 의 `backend-dependencies` 작업이 `cargo deny --locked check` 를 돌립니다.
- 로컬: `cargo install cargo-deny`(또는 릴리스 바이너리) 후 `cd backend && cargo deny --locked check`.
  2026-12-01 에 cargo-deny 0.22.2 로 로컬과 CI 양쪽에서 돌려 통과를 확인했습니다.
- 관리 중단(unmaintained) 경고는 직접 의존하는 크레이트만 실패로 칩니다(`unmaintained = "workspace"`).
  간접 의존은 아래 표로 관리합니다(cargo-deny 가 보고하지 않으므로 `ignore` 에 적지 않습니다).

## 패스키(WebAuthn) 크레이트

- `webauthn-rs` 0.6.2 (MPL-2.0, kanidm): 패스키 로그인의 서버 쪽 검증. `default-features = false` 에 `conditional-ui`
  (사용자 이름 없는 로그인)만 켭니다. 암호 연산은 `crypto-glue` 를 거친 RustCrypto 로, OpenSSL 을 쓰지 않습니다
  (`cargo tree -i openssl-sys` 는 아무것도 찾지 못해야 하고, `deny.toml` 의 `openssl-sys` 금지에 걸리지 않습니다).
- `serde_with` 는 3.16.1 로 잠겨 있습니다. 더 새 버전은 `serde_json` 1.0.151 이상을 요구해 기존 잠금(1.0.149)을
  바꾸게 되므로, 올릴 때는 `serde_json` 과 함께 올립니다.
- `webauthn-authenticator-rs` 0.6.2 (`softpasskey`)는 테스트 전용(dev-dependency) 소프트웨어 인증기입니다. 릴리스 바이너리에 들어가지 않습니다.
- MPL-2.0 은 파일 단위 카피레프트입니다. 이 크레이트들의 소스를 고치지 않고 그대로 쓰므로 추가 의무는 고지뿐이고,
  릴리스의 `THIRD_PARTY_LICENSES.md` 에 자동으로 들어갑니다 (`packaging/licenses.json` 의 `allow_with_conditions`).

## 교체가 필요한 크레이트

| 크레이트 | 버전 | 들어오는 경로 | 상태 | 계획 |
|---|---|---|---|---|
| `actix-web-actors` | 4.3.1+deprecated | 직접 (터미널·공유·VNC/RDP·시리얼·받아쓰기 WebSocket, 9개 파일) | 폐기(deprecated), actix 액터 모델에 묶임 | `actix-ws` 로 옮깁니다. 액터(`StreamHandler`/`ctx.text`) 대신 `actix_ws::handle` 이 주는 `Session`/`MessageStream` 을 tokio 작업에서 다루는 구조라 파일마다 손이 갑니다. 터미널(`pty.rs`, `mod.rs`)부터 한 번에 하나씩, 각 단계마다 WebSocket 스모크(`smoke-terminal-*`, 공유 링크)로 확인. 끝나면 `actix` 의존도 뺍니다. |
| `serde_yaml` | 0.9.34+deprecated | `kube-client` 0.95 | 폐기 | NabiMan 코드는 쓰지 않습니다. kube 를 올릴 때 사라지는지 `cargo tree -i serde_yaml` 로 확인합니다. |
| `backoff` | 0.4.0 | `kube-runtime` 0.95 | 관리 중단 (RUSTSEC-2025-0012, 번호는 첫 CI 실행으로 확인) | kube 업그레이드로 해결 (새 kube-runtime 이 다른 재시도 크레이트를 쓰는지 `cargo tree -i backoff` 로 확인). |
| `instant` | 0.1.13 | `backoff` ← `kube-runtime` | 관리 중단 (RUSTSEC-2024-0384) | `backoff` 와 함께 사라집니다. |
| `derivative` | 2.2.0 | `kube-runtime` 0.95 | 관리 중단 (RUSTSEC-2024-0388) | kube 업그레이드로 해결 (`cargo tree -i derivative` 로 확인). |
| `rustls-pemfile` | 2.2.0 | `kube-client` 0.95 | 관리 중단 (기능이 `rustls-pki-types` 로 옮겨감) | kube 업그레이드로 해결. NabiMan 코드는 직접 쓰지 않습니다. |

### kube 업그레이드 (0.95 → 최신)

위 표의 다섯 개가 모두 `kube` 0.95 에서 옵니다. 한 번에 정리하는 길은 kube 와 `k8s-openapi` 를 함께 올리는 것입니다.

1. `kube`, `k8s-openapi` 버전을 올리고 `features = ["latest"]` 를 새 버전의 쿠버네티스 버전 기능 이름으로 맞춥니다.
2. `mec/services/kube_real/` 의 API 변경(주로 `Api::*` 의 인자, `runtime::watcher` 설정)을 고칩니다.
3. `cargo test` 와 MEC 스모크(mock 모드)로 확인하고, 실제 클러스터에서는 읽기 전용 조회부터 확인합니다.
4. `deny.toml` 의 `ignore` 세 줄을 지웁니다.

이번 단계(Phase 3)에서는 바꾸지 않았습니다. 사소한 교체가 아니고, MEC 실클러스터 확인이 필요하기 때문입니다.

## 2026-12-01 점검: 올린 것과 예외로 둔 것

v1.0.0 릴리스 전 점검에서 권고 40여 건이 나왔습니다. 대부분은 버전을 올려 없앴습니다.

| 크레이트 | 전 → 후 | 없앤 권고 |
|---|---|---|
| `actix-http` | 3.18.12 → 3.22.1 | 청크 trailer·bare LF·chunk extension 요청 경계, 압축 해제 한도, keep-alive 부분 요청 시간 제한 (RUSTSEC-2026-0446/0448/0455/0552/0553/0554) |
| `actix-web` | 4.13.0 → 4.20.0 | 압축된 요청 본문이 추출기 한도 전에 메모리를 씀 (RUSTSEC-2026-0447) |
| `actix-files` | 0.6.10 → 0.7.5 | Windows 짧은 이름 (RUSTSEC-2026-0443; Linux 에는 해당 없음) |
| `rustls` | 0.23.45 → 0.23.46 | RUSTSEC-2026-0346~0349 |
| `rustls-webpki`, `webpki-roots` | 0.103.15 → 0.103.17, 1.0.7 → 1.0.12 | 신뢰가 철회된 중간 인증서 (RUSTSEC-2026-0381/0382) |
| `russh` (+`rsa` 0.10.0, `ssh-key` rc.12, `crypto-glue` 0.2.3) | 0.64.1 → 0.65.4 | agent confirm 제약 (RUSTSEC-2026-0495), RSA Marvin (RUSTSEC-2023-0071) |
| `rusqlite` / `libsqlite3-sys` | 0.31 → 0.43 / 0.28 → 0.40 | 번들 SQLite CVE-2026-119375 (RUSTSEC-2026-0459) |
| `tokio` | 1.53.2 → 1.54.1 | `AsyncFd` I/O 안전성 (RUSTSEC-2026-0386) |
| `zstd`, `zstd-safe`, `zstd-sys` | 0.13.3 → 0.14.5 등 | RUSTSEC-2026-0391/0398/0403/0410 |
| `crypto-bigint`, `ctutils` | 0.7.5(yanked) → 0.7.11, 0.4.2 → 0.4.8 | 상수 시간 (RUSTSEC-2026-0385/0387) |
| `url` | 2.5.8 → 2.5.9 | `blob:` 중첩 스택 오버플로 (RUSTSEC-2026-0592) |
| `curve25519-dalek` 5.x | 5.0.0 → 5.1.0 | AVX-512 (RUSTSEC-2026-0620, 5.x 쪽) |

`scripts/verify-http-dependencies.py` 의 기준 버전도 actix-http 3.22.1 로 옮겼습니다. 3.18.12 → 3.22.1 사이의 변경 기록
(요청 경계 수정 외에 `TCP_NODELAY` 기본 켜짐, WebSocket 핸드셰이크·Close 프레임 검증 강화, 4.18.2 의 메서드 불일치 405)을 읽었고,
백엔드 테스트 전체와 터미널·공유·로그인 스모크로 확인했습니다.

아래는 고친 버전으로 올릴 수 없어 `backend/deny.toml` 의 `ignore` 에 둔 것입니다. 모두 **영향받는 코드가 릴리스 바이너리에
컴파일되지 않거나 호출되지 않는** 경우이고, 확인 명령을 함께 적습니다. 조건이 바뀌면(기능을 켜거나 호출을 추가하면) 예외를 지워야 합니다.

| 권고 | 크레이트 | 왜 닿지 않는가 | 확인 | 없어지는 때 |
|---|---|---|---|---|
| RUSTSEC-2026-0258 | `h2` 0.3.27 | 테스트 클라이언트 `awc`(`actix-test`, dev-dependency)만 actix-http 의 `http2` 를 켭니다. 릴리스 바이너리에는 HTTP/2 코드가 없습니다 | `cargo tree -e normal,build -i h2@0.3.27` 이 비어 있음, `scripts/verify-http-dependencies.py` | actix-http 가 h2 0.4 로 옮길 때 |
| RUSTSEC-2026-0367, 0368, 0369, 0429, 0546 | `zip` 8.6.0 (`docx-rs` 0.4.22) | `ZipArchive::extract` 계열. NabiMan 은 docx-rs 로 문서를 **쓰기만** 하고(`mec/docgen/docx.rs`), docx-rs 도 extract 를 부르지 않습니다 | `grep -rn 'extract(' ~/.cargo/registry/src/*/docx-rs-0.4.22/src`, `grep -rn read_docx backend/src` | docx-rs 가 zip 9 로 옮기거나, docx 생성을 자체 ZIP 기록기(`terminal/sftp/zip.rs`)로 바꿀 때 |
| RUSTSEC-2026-0545 | `zip` 8.6.0 | `aes-crypto` 기능이 꺼져 있음 | `cargo tree -e normal -f '{p} {f}' -i zip` | 위와 같음 |
| RUSTSEC-2026-0547 | `zip` 8.6.0 | `legacy-zip` 기능이 꺼져 있음 | 위와 같음 | 위와 같음 |
| RUSTSEC-2026-0548 | `zip` 8.6.0 | `ZipStreamReader` 를 쓰지 않음 | 위 grep | 위와 같음 |
| RUSTSEC-2026-0543 | `chrono` 0.4 | 취약점이 아니라 관리 중단 공지입니다. 150여 개 파일이 직접 쓰고 `k8s-openapi`·`kube`·`russh-sftp`·`russh-util` 도 요구합니다 | - | `time` 으로 옮기는 작업(아래 계획) |
| RUSTSEC-2026-0594 | `cookie` 0.16.2 | `PrivateJar` 는 cookie 의 `private` 기능에만 있고, actix-web 을 `secure-cookies` 없이 쓰므로 컴파일되지 않습니다. 서버는 스스로 fork 하지도 않습니다 | `cargo tree -f '{p} {f}' -i cookie` 에 `private` 없음 | actix-web 이 cookie 0.18 로 옮길 때 |
| RUSTSEC-2026-0600 | `kube-client` 0.95 | `openssl-tls` 연결기 문제. kube 는 `rustls-tls` 만 켜고, `[bans]` 가 `openssl-sys` 를 금지합니다 | `cargo tree -i openssl-sys` 가 아무것도 찾지 못함 | kube 업그레이드 |
| RUSTSEC-2026-0620 | `curve25519-dalek` 4.1.3 | 4.0.0~4.1.3 의 AVX-512 백엔드는 nightly 컴파일러로 빌드할 때만 있습니다. 릴리스는 고정된 stable(1.97.1)로 빌드합니다 | 권고문의 버전 표, `release.yml` 의 toolchain | `ed25519-dalek` 3 과 x25519-dalek 3 을 쓰는 `age` 로 옮길 때 |

### chrono 교체 계획

`chrono` 는 관리 중단으로 공지되었습니다(RUSTSEC-2026-0543, 알려진 취약점은 없음). 직접 쓰는 곳이 많아(150여 파일, 주로
`Utc::now()`·RFC 3339 변환·`DateTime<Utc>` 직렬화) 릴리스 직전에 바꾸지 않았습니다. `time` 크레이트(이미 잠금 파일에 있음)로
모듈 단위로 옮기고, 저장된 시각 문자열 형식(RFC 3339)이 그대로인지 테스트로 고정한 뒤 진행합니다. kube 를 올려도 `k8s-openapi` 가
chrono 를 계속 쓰면 간접 의존으로는 남습니다.
