# 릴리스·설치·업데이트

이 문서는 나비맨을 고객 서버에 내보내는 전 과정을 다룹니다: 릴리스 만들기(태그 → CI → 서명된 패키지), 설치(명령 하나), 검증, 업데이트, 되돌리기.

- 패키지: `nabiman-linux-x86_64.tar.gz`, `nabiman-linux-aarch64.tar.gz`(Linux, glibc 2.28 이상: RHEL/Rocky/Alma 8 이상, Ubuntu 20.04 이상, Debian 10 이상). 각각 `.minisig`(서명), `.sha256`, `.cdx.json`(SBOM), `.manifest.json`, `.inventory.json`, `.licenses.json`이 함께 붙습니다.
- 릴리스 색인: `release-index.json`(+`.minisig`). 설치된 나비맨의 업데이트 화면이 읽습니다([아래](#릴리스-색인)).
- 서명: [minisign](https://jedisct1.github.io/minisign/) (Ed25519). 공개 키는 저장소의 [`nabiman-release.pub`](nabiman-release.pub)와 `install.sh` 안에 같은 값으로 들어 있습니다.
- 무중단 배포 검토: [zero-downtime.md](zero-downtime.md).

## 고객 서버에 설치

```sh
curl -fsSLO https://github.com/matrixism-cmyk/NabiMan/releases/latest/download/install.sh
sudo bash install.sh --install-deps
```

`install.sh`는 반드시 **릴리스에 붙은 것**을 씁니다. 그 안에 서명 공개 키가 들어 있습니다(저장소 브랜치의 `install.sh`는 키가 들어가기 전이면 설치를 거부합니다). `curl … | sudo bash`도 동작하지만, 받은 뒤 아래처럼 `install.sh` 자체의 서명을 확인하고 실행하기를 권합니다.

설치 스크립트가 하는 일:

1. 실행에 필요한 패키지(tmux, ssh, ssh-keygen, sshpass, socat)를 확인합니다. 없으면 배포판에 맞는 설치 명령을 보여 주고 멈춥니다. `--install-deps`면 apt/dnf로 설치합니다(`--with-optional`: guacd, LibreOffice, ffmpeg까지).
2. 패키지와 `.minisig`를 받아 **스크립트에 들어 있는 키와 검증 코드로** 서명을 확인합니다. 서명이 없거나, 다른 키이거나, 다른 파일(예: 다른 아키텍처)에 대한 서명이면 설치하지 않습니다. 받은 파일의 코드는 서명이 확인된 뒤에만 실행합니다.
3. manifest로 모든 파일의 해시·크기·권한을 확인하고 새 디렉터리에 풉니다.
4. 처음 설치라면 관리자 초기 비밀번호(12자 이상)를 묻습니다(`NABIMAN_PASSWORD`로 줄 수도 있음).
5. 아래 [설치 위치](#설치-위치)에 놓고, systemd unit을 설치·enable합니다. 시작은 `sudo systemctl start nabiman`.

선택 사항:

| 옵션 | 뜻 |
|---|---|
| `--version v1.2.0` | 최신 대신 특정 릴리스 |
| `--base-url https://mirror.example/nabiman/v1.2.0` | 사내 미러에서 받기(서명은 그대로 확인) |
| `--archive FILE [--signature FILE]` | 인터넷이 없는 서버: 미리 옮겨 둔 패키지로 설치(기본 서명 파일은 `FILE.minisig`) |
| `--insecure-skip-verify` | 서명 확인 생략. 다른 방법으로 검증한 경우에만, 운영 서버에는 쓰지 않습니다 |
| `NABIMAN_REPO=owner/repo` | 다른 GitHub 저장소의 릴리스 |

## 받은 파일 직접 검증하기

minisign이 있으면:

```sh
minisign -Vm nabiman-linux-x86_64.tar.gz -p nabiman-release.pub
minisign -Vm install.sh -p nabiman-release.pub
```

minisign 없이(Python 3 표준 라이브러리만):

```sh
python3 verify-release.py nabiman-linux-x86_64.tar.gz \
  --public-key-file nabiman-release.pub --require-signature \
  --extract-to ./nabiman-verified
```

`nabiman-release.pub`은 저장소(`docs/release/`)나 이미 설치된 서버의 `/etc/nabiman/release.pub`처럼 **릴리스와 다른 곳**에서 가져옵니다. 같은 릴리스에서 받은 키로 확인하면 의미가 없습니다. 출력의 `publisher_authenticated: true`와 `signed_version`을 확인합니다. 서명의 trusted comment에는 `version:<태그> file:<파일 이름>`이 들어 있고, 검증기는 파일 이름이 맞는지까지 봅니다.

`verify-release.py`는 `cryptography` 패키지가 있으면 그것으로, 없으면 스크립트 안의 RFC 8032 구현으로 Ed25519를 확인합니다.

## 릴리스 만들기

1. `backend/Cargo.toml`과 `frontend/package.json`의 `version`을 새 버전으로 올립니다(같은 값).
2. `CHANGELOG.md`의 `Unreleased`를 그 버전 제목(`## [1.2.0] - 날짜`)으로 옮깁니다. 이 항목이 GitHub 릴리스의 본문이 됩니다(`python3 scripts/release-notes.py v1.2.0`으로 미리 볼 수 있습니다).
3. 커밋하고 태그를 올립니다:
   ```sh
   git tag -a v1.2.0 -m "NabiMan 1.2.0"
   git push origin v1.2.0
   ```
4. `.github/workflows/release.yml`이 돕니다. **패키지를 다시 빌드하지 않고, CI가 그 커밋으로 이미 만들어 시험한 패키지를 그대로 서명해 냅니다(승격).** CI에 쓸 패키지가 없을 때만 예전처럼 여기서 빌드합니다. 아래 [릴리스 워크플로가 하는 일](#릴리스-워크플로가-하는-일)에 단계별로 적었습니다.
5. 릴리스 페이지에서 `.minisig`가 모든 파일에 붙었는지 보고, 위의 검증을 한 번 해 봅니다.

태그가 패키지 버전(`Cargo.toml`·`Cargo.lock`·`package.json`)과 다르거나, `CHANGELOG.md`에 그 버전 항목이 없거나, 서명 키가 아직 placeholder이거나, 출하되는 의존성의 라이선스가 정책 밖이면 릴리스는 실패합니다. 그 커밋의 CI가 **실패**로 끝났을 때도 실패합니다(CI를 고치거나 다시 돌린 뒤 릴리스 워크플로를 다시 실행).

가장 빠른 순서: 브랜치에 push → CI가 초록색이 되면 그 커밋에 태그. 이때 태그에서 게시까지 2~4분입니다. 태그를 커밋과 함께 올려도 됩니다. 릴리스가 CI가 끝나기를 기다렸다가(최대 40분) 승격합니다.

2026-12-04 측정: push에서 CI 전체 통과까지 약 7분(가장 긴 job은 aarch64 패키지), 승격 경로 예행연습(확인 → 두 패키지 내려받기·검증 → 색인·서명·검증)은 59초였습니다. 다시 빌드하던 예전 릴리스는 태그에서 게시까지 12~14분이었습니다.

### 릴리스 워크플로가 하는 일

| job | 하는 일 | 권한 |
|---|---|---|
| **resolve** | 가벼운 확인만: 서명 키 설정(`check-release-key.py`), 태그 = `Cargo.toml`·`Cargo.lock`·`package.json` 버전, `CHANGELOG.md`에 그 버전 항목, Docker 이미지 digest 고정. 그다음 `scripts/ci-run-for-commit.py`로 **이 커밋을 빌드한 CI 실행**을 찾아 승격할지 빌드할지 정합니다 | `contents: read`, `actions: read` |
| **promote** (승격) | 그 CI 실행의 산출물 `package-x86_64-unsigned`, `package-aarch64-unsigned`를 내려받아 `scripts/verify-ci-package.py`로 다시 확인합니다. 아키텍처마다 자기 러너에서 돌려 실행 파일에 직접 버전과 커밋을 묻습니다 | `contents: read`, `actions: read` |
| **build** (대체 경로) | 승격할 것이 없을 때만: 프런트 audit·타입·린트·테스트·빌드, Rust 1.97.1로 `cargo test --locked`, `scripts/build-release-binaries.sh`, 라이선스 검사, 패키징, 패키지 서버 smoke test, `scripts/check-release-compat.sh`, SBOM 검증, 그리고 승격과 같은 `verify-ci-package.py` | `contents: read` |
| **publish** | 두 패키지로 릴리스 색인(`scripts/release-index.py`)을 만들고, `scripts/sign-release.sh`로 파일마다 minisign 서명을 한 뒤 저장소의 공개 키로 전부 다시 확인하고, GitHub 릴리스에 붙입니다(`install.sh`와 그 서명 포함) | `release` environment, `contents: write` |

서명 키는 publish만 봅니다. 내려받은 산출물이나 빌드 스크립트가 도는 job에는 비밀도 쓰기 권한도 없습니다.

**어느 CI 실행을 쓰나.** 다음을 모두 만족하는 실행만 셉니다: 이 저장소의 `.github/workflows/ci.yml`, `push`로 시작(풀 리퀘스트 실행은 쓰지 않으므로 포크의 코드가 만든 산출물은 들어올 수 없음), 커밋 ID가 태그의 커밋과 정확히 같음.

| 그 커밋의 CI | 결정 |
|---|---|
| 성공했고 두 패키지가 아직 남아 있음(보존 14일) | **승격** |
| 아직 도는 중 / 아직 안 보임 | 끝날 때까지 기다림(최대 40분) / 나타날 때까지 45초 기다림. 그래도 없으면 빌드 |
| 실행이 없음(문서만 바꾼 커밋), 취소됨, 패키지가 만료됨 | **빌드**(대체 경로, 12~14분) |
| 실패 | 릴리스 중단. CI를 고치거나 실패한 job을 다시 돌린 뒤 릴리스를 다시 실행 |

**승격 전에 다시 확인하는 것**(`scripts/verify-ci-package.py`, 비교 기준은 전부 태그를 체크아웃한 저장소이고 산출물이 스스로 말하는 것은 믿지 않습니다): 파일 구성이 정확히 패키지 하나, `.sha256`이 맞음, 저장소의 `verify-release.py`가 manifest로 모든 파일을 확인, 옆에 붙는 manifest·SBOM·inventory·licenses 파일이 패키지 안의 것과 같음, `VERSION` = 태그, 패키지에 들어간 `packaging/`·`nabiman.service`·`LICENSE`·`management-recovery.py`·`verify-release.py`가 태그의 파일과 바이트 단위로 같음, `nabiman-server --version`과 `nabiman-privileged-helper --version`이 `<버전> (<태그 커밋 12자리>)`.

**버전 문자열.** CI는 패키지의 `VERSION`을 `v<Cargo.toml 버전>`으로 씁니다. 태그는 그 값과 같아야만 릴리스가 진행되므로, 태그된 커밋의 CI 패키지는 이미 태그 이름을 담고 있습니다. `nabiman-update --version v1.2.0`이 받은 패키지의 `VERSION`을 요청한 버전과 비교하는 확인도 그대로 통과합니다. 실행 파일에 기록되는 커밋은 CI가 `NABIMAN_GIT_COMMIT`으로 넘긴 그 커밋입니다.

**예행연습(게시하지 않음).** Actions → Release → Run workflow(브랜치 선택), 또는:

```sh
gh workflow run release.yml --ref <브랜치>              # 승격 경로(그 브랜치 HEAD의 CI 패키지)
gh workflow run release.yml --ref <브랜치> -f path=build # 대체 경로 전체를 연습
```

태그 없이 같은 job과 스크립트를 돌리되, 마지막 `rehearse` job이 그 자리에서 만든 일회용 키로 서명·검증하고 아무것도 게시하지 않습니다. `release` environment에 들어가지 않으므로 실제 서명 키에 닿을 수 없습니다. 버전은 `v<Cargo.toml 버전>`을 씁니다.

### 어느 배포판에서 실행되나 (glibc 2.28)

실행 파일 세 개(`nabiman-server`, `nabiman-privileged-helper`, `nabiman-recovery`)는 AlmaLinux 8 컨테이너(glibc 2.28) 안에서 빌드해 glibc 2.28 이상인 배포판에서 실행됩니다. 정적(musl) 빌드 대신 이 방식을 고른 이유: musl은 NSS를 쓰지 않아 LDAP·sssd 계정과 `nsswitch.conf`의 호스트 이름 조회가 달라지는데, 나비맨은 OS 계정을 다루고 어차피 시스템의 tmux·ssh를 실행하므로 지금까지와 똑같이 동작하는 glibc 쪽이 안전합니다.

- `scripts/build-release-binaries.sh`: 호스트의 rustup 툴체인과 cargo 캐시를 컨테이너에 넘겨 `backend/target/glibc228/release/`에 빌드합니다. 이미지는 digest로 고정되어 있습니다.
- `scripts/check-release-compat.sh 패키지.tar.gz`: 세 실행 파일이 요구하는 glibc 기호 버전이 2.28 이하인지 보고(`objdump -T`), Rocky Linux 8과 Ubuntu 22.04 컨테이너 안에서 패키지의 서버를 실제로 띄워 `GET /healthz`와 웹 화면이 답하는지 확인합니다. 하나라도 안 되면 릴리스가 실패합니다.
- 브랜치 CI(`release-package` job)가 같은 두 스크립트로 **두 아키텍처의** 패키지를 만들고 확인합니다(x86_64는 `ubuntu-24.04`, aarch64는 `ubuntu-24.04-arm`). 이것이 곧 릴리스 빌드입니다: 만든 패키지를 `package-x86_64-unsigned`, `package-aarch64-unsigned` 산출물로 14일 동안 남기고, 그 커밋에 태그가 붙으면 릴리스 워크플로가 이 파일들을 서명해 냅니다. 14일이 지난 커밋에 태그를 붙이면 릴리스가 다시 빌드합니다. 서명 전이므로 시험 서버에서는 `install.sh --archive nabiman-linux-x86_64.tar.gz --insecure-skip-verify`로만 씁니다.

`v1.0.0`은 러너(Ubuntu 24.04)에서 바로 빌드해 glibc 2.38이 필요했고, Ubuntu 22.04와 RHEL/Rocky 8·9에서 실행되지 않았습니다.

### 릴리스 색인

`release-index.json`은 릴리스에 무엇이 들어 있는지를 적은 작은 파일입니다. 다른 산출물처럼 서명하고(`trusted comment: nabiman version:<태그> file:release-index.json`), 설치된 나비맨은 서명을 확인한 뒤에만 읽습니다.

```json
{
  "schema": 1,
  "version": "v1.0.1",
  "channel": "stable",
  "released_at": "2026-12-02T09:00:00Z",
  "min_upgrade_from": "v1.0.0",
  "components": [{
    "id": "core", "version": "v1.0.1", "requires": {},
    "artifacts": {
      "x86_64":  {"file": "nabiman-linux-x86_64.tar.gz",  "sha256": "…", "size": 41234567},
      "aarch64": {"file": "nabiman-linux-aarch64.tar.gz", "sha256": "…", "size": 40123456}
    },
    "restart": "service", "data_format": 1,
    "notes_ko": "### 수정\n- …", "notes_en": ""
  }]
}
```

- `released_at`: 태그가 가리키는 커밋의 시각(UTC). 같은 버전의 색인을 다시 내면 이 값이 더 늦어야 받아들여집니다.
- `notes_ko`: `CHANGELOG.md`의 그 버전 항목입니다. 변경 기록은 한국어로 쓰므로 `notes_en`은 보통 비어 있고, 화면은 그때 한국어 내용을 그대로 보여 줍니다. 항목 안에 `### English` 제목을 두면 그 아래가 `notes_en`이 됩니다.
- `data_format`과 `min_upgrade_from`은 [`packaging/release-meta.json`](../../packaging/release-meta.json)에서 옵니다.
  - `data_format`: 데이터 디렉터리의 형식 번호(지금 1). **이전 버전이 열 수 없게 데이터가 바뀌는 릴리스에서 1 올립니다**(SQLite 마이그레이션 단계 추가, JSON 저장 형식의 호환되지 않는 변경). 같은 파일에 데이터베이스별 스키마 버전이 적혀 있고, 마이그레이션 단계를 추가하면 백엔드 테스트(`data_format_is_reviewed_whenever_a_schema_changes`)가 이 파일을 고치라고 실패하므로 그때 올릴지 정합니다. 화면은 이 번호가 올라가는 업데이트에 "되돌리려면 데이터 스냅숏도 복원해야 함"을 표시합니다.
  - `min_upgrade_from`: 이 버전으로 바로 올 수 있는 가장 낮은 버전. 그보다 낮은 서버에서는 화면이 중간 버전을 먼저 설치하라고 안내하고 단추를 끕니다. 중간 버전을 거쳐야 하는 데이터 이전이 생길 때만 올립니다.
- 만들기·시험: `scripts/release-index.py`, `scripts/test-release-index.py`.

### aarch64 빌드

GitHub 호스팅 arm64 러너(`ubuntu-24.04-arm`)로 네이티브 빌드해서, x86_64와 똑같이 패키지 서버 smoke test까지 돌립니다(CI의 `release-package`와 릴리스의 `promote`·`build` 모두). 이 러너는 공개 저장소에서는 무료이고, **비공개 저장소에서는 arm64 larger runner가 되는 요금제**가 필요합니다. 쓸 수 없으면 matrix의 aarch64 항목을 x86_64 러너 + [`cross`](https://github.com/cross-rs/cross)(`cross build --release --locked --target aarch64-unknown-linux-gnu`)로 바꾸고 그 항목의 smoke test를 뺍니다(교차 빌드한 실행 파일은 x86_64 러너에서 실행할 수 없습니다).

### 서명 키 만들기와 GitHub 설정 (처음 한 번)

개인 키는 저장소에 절대 넣지 않습니다. 오프라인 컴퓨터에서 만들고 사본을 안전한 곳(금고, 비밀번호 관리자)에 둡니다.

```sh
minisign -G -p nabiman-release.pub -s nabiman-release.key   # 암호를 묻습니다
# CI에서 암호 없이 쓰려면: minisign -G -W -p … -s …
```

1. `nabiman-release.pub`의 두 줄로 `docs/release/nabiman-release.pub`을 바꾸고, 둘째 줄(키)을 `install.sh`의 `NABIMAN_RELEASE_PUBKEY='…'`에 넣습니다. `python3 scripts/check-release-key.py`가 통과해야 합니다.
2. GitHub → Settings → Environments → **release**를 만들고 Deployment branches and tags를 `v*` 태그로 제한, Required reviewers를 지정합니다.
3. 그 environment의 secret으로 `MINISIGN_SECRET_KEY`(= `nabiman-release.key` 파일 내용 전체)와, 암호를 걸었다면 `MINISIGN_PASSWORD`를 넣습니다.
4. Settings → Rules에서 `v*` 태그를 보호합니다(만들기·지우기를 관리자만).

키를 바꾸면(분실·유출) 새 키로 위 1~3을 다시 하고, 이미 설치된 서버의 `/etc/nabiman/release.pub`도 새 키로 바꿔야 `nabiman-update`가 새 릴리스를 받아들입니다. 유출이면 예전 키로 서명된 릴리스를 내리고 고객에게 알립니다.

### 라이선스

패키징 때 `scripts/release-inventory.py licenses`가 Cargo(`cargo metadata --locked`)와 npm(`package-lock.json`, `node_modules`) 의존성의 SPDX 라이선스를 모아 `packaging/licenses.json` 정책과 비교합니다. 패키지에는 `LICENSE`, `NOTICE`(의존성의 NOTICE 포함), `THIRD_PARTY_LICENSES.md`(목록과 라이선스 원문), `licenses.json`이 들어갑니다. GPL/LGPL 같은 항목은 패키지·버전별로 `reviewed`에 검토 사유를 적어야 통과하고, 모르는 라이선스는 실패합니다. 로컬에서 보려면:

```sh
python3 scripts/release-inventory.py licenses --source . --out /tmp/nabiman-licenses --report-only
```

### 컨테이너 이미지

```sh
docker build --build-arg NABIMAN_GIT_COMMIT=$(git rev-parse HEAD) -t nabiman .
```

기반 이미지는 digest로 고정되어 있습니다(`Dockerfile` 첫머리에 갱신 방법). CI는 digest 없는 `FROM`을 실패로 봅니다(`scripts/check-docker-pins.sh`). 이미지 안의 경로도 아래 설치 위치와 같습니다.

## 설치 위치

릴리스마다 `/usr/local/lib/nabiman/<버전>/`에 따로 풀어 두고, 아래의 고정 경로는 `current`를 가리키는 링크입니다. systemd unit과 문서의 경로는 버전이 바뀌어도 그대로입니다.

```
/usr/local/lib/nabiman/v1.2.0/        검증한 패키지 그대로(실행 파일, static, 도구, unit)
/usr/local/lib/nabiman/v1.1.0/
/usr/local/lib/nabiman/current  -> v1.2.0     지금 쓰는 버전
/usr/local/lib/nabiman/previous -> v1.1.0     --rollback이 돌아갈 버전
```

`install.sh`, `make install`, 컨테이너 이미지가 모두 같은 위치를 씁니다. 문서와 예시도 이 위치를 기준으로 합니다.

| 경로 | 내용 |
|---|---|
| `/usr/local/bin/nabiman-server` | API·웹 서버 |
| `/usr/local/bin/nabiman-privileged-helper` | root helper(설치만 합니다. 서비스는 Phase 4에서 켭니다) |
| `/usr/local/bin/nabiman-recovery`, `/usr/local/bin/management-recovery.py` | 오프라인 복구 도구 |
| `/usr/local/bin/nabiman-update` | 업데이트·되돌리기(아래) |
| `/usr/local/share/nabiman/static` | 웹 화면 |
| `/var/lib/nabiman` | 데이터: 회원, 키, DB(0700, root) |
| `/etc/nabiman/nabiman.env` | 이 서버만의 설정(`NABIMAN_PORT=…` 등). unit 파일은 고치지 않습니다 |
| `/etc/nabiman/release.pub` | 릴리스 서명 공개 키(업데이트가 서명을 이 키로 확인합니다) |
| `/etc/systemd/system/nabiman.service` | 서비스 unit(패키지의 `nabiman.service`) |

## 실행에 필요한 패키지

`install.sh`가 확인하고, 없으면 배포판별 설치 명령을 알려 준 뒤 멈춥니다. `--install-deps`를 주면 직접 설치합니다(`--with-optional`을 더하면 선택 항목까지).

| 명령 | 용도 | apt (Debian/Ubuntu) | dnf (Fedora/RHEL) |
|---|---|---|---|
| `tmux` | 웹 터미널 세션 | `tmux` | `tmux` |
| `ssh`, `ssh-keygen` | 원격 서버 접속, 키 | `openssh-client` | `openssh-clients` |
| `sshpass` | 비밀번호 SSH 접속 | `sshpass` | `sshpass`(RHEL 계열은 EPEL) |
| `socat` | 포트 중계 | `socat` | `socat` |
| `guacd` (선택) | 브라우저 RDP/VNC 콘솔 | `guacd` | `guacd`(EPEL) |
| `soffice` (선택) | Office 문서 미리보기 | `libreoffice-core` | `libreoffice-core` |
| `ffmpeg` (선택) | 동영상 미리보기 | `ffmpeg` | `ffmpeg-free` |

## 서비스 unit

`nabiman.service`는 지금 `User=root`로 돕니다. API가 시작한 모든 프로세스, 곧 웹 터미널의 root 셸까지 unit의 제한을 그대로 물려받기 때문에, 서버 관리 자체를 막는 systemd 샌드박스 옵션(`ProtectSystem`, `ProtectHome`, `PrivateTmp`, `NoNewPrivileges` 등)은 넣지 않았습니다. 옵션마다 넣지 않은 이유는 unit 파일 주석에 있습니다. 넣은 것은 다음과 같습니다.

- `KillMode=process`: 재시작·업데이트 때 API만 멈추고 터미널의 tmux 세션은 남겨, 새 API가 같은 세션에 다시 붙습니다(기본값이면 재시작마다 모든 터미널이 끊깁니다).
- `StateDirectory=nabiman`(0700), `ConfigurationDirectory=nabiman`.
- `LimitCORE=0:infinity`: API 메모리(JWT 비밀, 복호화한 자격 증명)가 core 파일로 남지 않게 합니다. 터미널에서 필요하면 `ulimit -c`로 올릴 수 있습니다.

API를 root가 아닌 사용자로 옮기는 일은 Phase 4입니다([서비스 제어 경계](../commercialization/privileged-service-control.md), `packaging/nabiman-service-mode.service`, `install.sh --mode service`). 그 단위는 전체 샌드박스를 겁니다.

## 업데이트와 되돌리기

```sh
sudo nabiman-update                    # 최신 릴리스로
sudo nabiman-update --version v1.3.0   # 특정 릴리스로
sudo nabiman-update --archive ./nabiman-linux-x86_64.tar.gz   # 인터넷 없는 서버(옆에 .minisig)
sudo nabiman-update --rollback         # 바로 전 버전으로
nabiman-update --list                  # 설치된 버전, current/previous 표시
```

`nabiman-update`가 하는 일:

1. 패키지와 `.minisig`를 받습니다(`--base-url`로 받을 폴더를 직접 주거나, `nabiman.env`의 `NABIMAN_UPDATE_BASE_URL`로 사내 미러 지정). `--version`을 주었는데 받은 패키지가 다른 버전이면 멈춥니다.
2. **지금 돌고 있는 버전의** `verify-release.py`와 `/etc/nabiman/release.pub`로 서명과 manifest를 확인합니다. 받은 파일 안의 코드나 키는 믿지 않습니다. 서명이 없거나 맞지 않으면 멈춥니다(`--insecure-skip-verify`는 시험용).
3. 현재보다 낮은 버전이면 멈춥니다(`--allow-downgrade`, 또는 `--rollback`).
4. `/usr/local/lib/nabiman/<버전>/`에 풀고 `current`를 바꾼 뒤(`previous`는 직전 버전) 서비스를 재시작합니다. root helper 서비스가 켜져 있으면 그것도 재시작합니다.
5. 상태를 확인합니다: systemd의 MainPID가 새 실행 파일인지, 그리고 `GET /api/healthz`가 200이거나(이 경로가 생기면) `GET /`이 웹 화면을 주고 `GET /api/server/status`가 401/200으로 API가 직접 답하는지. 기본 60초(`--health-timeout`), 주소는 `/etc/nabiman/nabiman.env`의 `NABIMAN_PORT`(`--health-url`로 바꿀 수 있음).
6. 확인에 실패하면 **스스로 이전 버전으로 되돌리고** 재시작·확인한 뒤 실패로 끝납니다. 실패한 버전은 조사용으로 남깁니다.
7. 성공하면 최근 N개(`--keep`, 기본 3)와 current/previous만 남기고 오래된 버전을 지웁니다. 데이터(`/var/lib/nabiman`)는 읽기만 하고(아래 스냅숏) 바꾸지 않습니다.

업데이트와 되돌리기는 한 번에 하나만 돕니다(`/var/lib/nabiman-update/lock`). 단계마다 `/var/lib/nabiman-update/state.json`에 어디까지 왔는지 적고(받기 → 서명 확인 → 데이터 백업 → 교체 → 재시작 → 정상 확인 → 완료 / 되돌림 / 실패), 끝난 작업은 `history.jsonl`에 한 줄씩 남깁니다. 화면의 진행 표시와 기록이 이 파일들을 읽습니다.

**업데이트 전 데이터 스냅숏.** 교체하기 전에 지금 돌고 있는 버전의 `nabiman-recovery snapshot`으로 데이터 디렉터리를 `/var/lib/nabiman-update/snapshots/pre-<새 버전>-<시각>/nabiman-state-….tar.gz`에 담습니다([데이터 백업](../operations/data-and-backup.md)의 스냅숏과 같은 것: 서버를 멈추지 않고, 데이터베이스는 일관된 사본으로, 캐시·녹화·`backups/`·`secret.key`는 빼고). 최근 2개를 남깁니다(`--snapshot-keep N`, 또는 `nabiman.env`의 `NABIMAN_UPDATE_SNAPSHOT_KEEP`; `0`이나 `--no-snapshot`이면 만들지 않음). 스냅숏을 만들지 못하면 아무것도 바꾸지 않고 멈춥니다. 되돌릴 때 데이터까지 돌려야 하면 `nabiman-recovery restore-state`로 새 디렉터리에 복원합니다.

`--rollback`은 `previous`로 바꾸고 재시작·확인합니다. 그것도 답하지 않으면 그대로 두고 실패를 알립니다(두 버전 사이를 오가지 않습니다).

예전 `install.sh`로 깐 서버(실행 파일이 `/usr/local/bin`에 직접 있는 경우)에는 새 `install.sh`를 한 번 실행합니다. 기존 파일은 `/usr/local/lib/nabiman/legacy-<시각>/`으로 옮겨 하나의 버전으로 남기므로 `--rollback`으로 돌아갈 수 있습니다.

되돌리기는 프로그램만 바꾸고 데이터는 되돌리지 않습니다. 데이터 형식이 바뀐 버전(`data_format`이 올라간 릴리스)에서 되돌릴 때는 위의 업데이트 전 스냅숏을 복원해 씁니다([데이터 백업](../operations/data-and-backup.md)).

## 화면에서 업데이트

**시스템 → 나비맨 업데이트**(최고관리자만 보입니다)에서 새 버전을 확인하고 설치합니다. 새 버전이 확인되면 화면 위쪽에 "새 버전 v1.x.y"가 나타납니다(버전마다 닫을 수 있음).

- **확인**: 하루에 한 번, 그리고 "지금 확인"을 누를 때 `release-index.json`과 `.minisig`를 받습니다. 서명을 `/etc/nabiman/release.pub`로 확인한 다음에만 내용을 읽습니다. 서명이 틀리거나, 서명 뒤에 내용이 바뀌었거나, 다른 파일의 서명이거나, 형식(`schema`)을 모르거나, 설치된 버전보다 낮거나, 전에 확인한 색인보다 오래된 것(재사용)이면 받아들이지 않고 이유를 보여 줍니다. 설정은 [설정](../operations/configuration.md#업데이트)의 `update_*`.
- **설치 형태**에 따라 화면이 다릅니다.

  | 형태 | 판별 | 화면 |
  |---|---|---|
  | 패키지 설치 (`packaged`) | 실행 파일이 `/usr/local/lib/nabiman/<버전>/nabiman-server`이고 `current` 링크와 `/usr/local/bin/nabiman-update`가 있고 systemd가 도는 서버 | "지금 업데이트", "이전 버전으로 되돌리기", 설치된 버전 목록 |
  | 패키지 설치, systemd 없이 (`managed`) | `update_conf`가 가리키는 배치에서 실행 중인 서버([아래](#systemd-없이컨테이너supervisor)) | 패키지 설치와 같음. 설치 위치(`LIB_DIR`, `update.conf`)를 함께 표시 |
  | 소스 빌드 설치 (`source`) | 그 밖의, systemd가 도는 서버 | 단추 없음. 이유와 패키지 설치로 옮기는 방법(이 문서의 「고객 서버에 설치」) |
  | 개발 서버 (`dev`) | 그 밖의, systemd가 없는 서버 | "개발 서버: 직접 배포". 알림과 목록만 |

- **개발 빌드**: 버전 폴더에서 돌고 있지만 그 버전의 릴리스가 아닌 빌드(손으로 배포한 빌드, 릴리스 전 커밋의 CI 패키지)는 화면에 "개발 빌드: 릴리스보다 앞선 빌드일 수 있습니다"로 표시합니다(`current.dev_build`). 판별은 셋 중 하나입니다: 폴더 이름이 서버가 알리는 버전과 다름(`dev-<커밋>`), 폴더의 `VERSION`이 그 버전과 다름(`v1.0.2-15-g230dc32`), 실행 중인 파일이 폴더의 `release-manifest.json`에 적힌 것과 다름. 개발 빌드가 알리는 버전과 최신 릴리스가 같으면 새 버전으로 알리지 않고(위쪽 알림도 없음), 더 새로운 릴리스가 있으면 단추가 그대로 나오며 확인 창이 "릴리스를 설치하면 개발 빌드가 릴리스로 바뀐다"고 알려 줍니다. 버전 폴더 밖에서 도는 서버(소스 빌드·개발 서버)는 판별하지 않습니다.

- **설치**: "지금 업데이트"를 누르면 확인 창을 거쳐 `systemd-run --unit=nabiman-self-update --collect … /usr/local/bin/nabiman-update --version <버전>`이 실행됩니다(되돌리기는 `--rollback`). 별도의 임시 unit이므로 업데이트가 API(와 도우미)를 재시작해도 끝까지 돌고, unit 이름이 하나라 실행 중에는 두 번째가 시작되지 않습니다. 요청에서 오는 값은 버전 하나뿐이고(`vMAJOR.MINOR.PATCH` 꼴만), 그 버전도 서명이 확인된 색인의 최신 버전과 같아야 합니다. 주소·옵션은 넘길 수 없습니다. 패키지의 서명은 `nabiman-update`가 다시 확인합니다.
- **누가 실행하나**: 명령은 한 곳(`privileged::system_ops::self_update_plan`)에서 만들어 두 경로가 똑같은 것을 실행합니다.
  - **root 모드**(기본 설치, `install.sh`): API가 이미 root이므로 그 명령을 직접 실행합니다. 따로 설정할 것이 없습니다.
  - **서비스 모드**(`install.sh --mode service`: API는 `nabiman` 사용자): 권한 도우미에 `self_update {version}` 작업을 요청하고, 도우미가 실행합니다. API는 직접 실행하지 않습니다. `/etc/nabiman/privileged-system.json`에 `"self_update": true`가 있어야 합니다. 새로 서비스 모드로 설치하면 들어 있고, 이전에 설치한 서버에는 이 줄을 더한 뒤 `systemctl restart nabiman-privileged-helper`를 합니다. `v1.0.0`의 도우미는 이 줄이 있는 정책 파일을 읽지 못하므로, `v1.0.0`으로 되돌리기 전에는 지웁니다.
  - 단추가 꺼지는 경우와 표시되는 이유: 서비스 모드인데 도우미가 돌지 않음, root도 아니고 도우미도 없음(root 모드 설정인데 일반 사용자로 실행), `systemd-run`이나 `/usr/local/bin/nabiman-update`가 없음. 그때는 서버에서 `sudo nabiman-update`를 씁니다.
- **진행**: 단계(받기 → 서명 확인 → 데이터 백업 → 교체 → 재시작 → 정상 확인)를 보여 주고, 서버가 재시작하는 동안에는 "다시 연결하는 중"으로 기다렸다가 결과를 보여 줍니다. 새 버전이 정상으로 올라오지 않으면 `nabiman-update`가 스스로 이전 버전으로 되돌리고, 화면은 그 사실과 이유를 보여 줍니다.
- **기록**: 누가 언제 어느 버전에서 어느 버전으로 올렸고 어떻게 끝났는지 감사 로그에 남고(요청과 결과 각각), 설정된 알림 채널로도 결과를 보냅니다. 화면의 "업데이트 기록"은 서버에서 직접 실행한 `nabiman-update`도 함께 보여 줍니다.

API(최고관리자 전용): `GET /api/system/update`, `POST /api/system/update/check`, `POST /api/system/update/apply {"component":"core","version":"v1.0.1"}`, `POST /api/system/update/rollback`, `GET /api/system/update/history`.

## CI가 돌지 않는 커밋, 취소되는 실행

**문서만 바꾼 커밋은 CI를 돌리지 않습니다.** `.github/workflows/ci.yml`의 `paths`가 정합니다: 전부(`**`)에서 아래를 빼고, 코드가 읽는 문서는 다시 넣습니다. 문서와 코드를 함께 바꾼 커밋(또는 한 번의 push에 둘이 섞인 경우)은 평소대로 돕니다.

| 빼는 것 | 왜 안전한가 |
|---|---|
| `docs/**` | 사람이 읽는 문서입니다. 빌드·테스트·패키지가 읽는 파일은 아래에서 다시 넣습니다 |
| `README.md`, `frontend/README.md` | 어디에도 들어가지 않고 어떤 검사도 읽지 않습니다 |

| 다시 넣는 것(바뀌면 CI가 돎) | 누가 읽나 |
|---|---|
| `docs/release/nabiman-release.pub` | 서버에 컴파일되어 들어가고(`system_update/settings.rs`), `check-release-key.py`가 `install.sh`의 키와 비교 |
| `docs/orchestration/guide-ko.md` | 서버에 컴파일되어 들어감(`terminal/claude_control.rs`) |
| `docs/security/route-access.md` | 코드에서 생성하는 문서. `cargo test`가 내용을 비교 |
| `docs/operations/**` | `cargo test`가 `configuration.md`, `nabiman.example.toml`, `this-box-config.md`를 읽어 설정 목록과 비교 |

그 밖의 `.md`는 빼지 않습니다. `CHANGELOG.md`는 버전·릴리스 노트 검사와 릴리스 색인이 읽고, `packaging/` 아래 파일은 종류와 관계없이 패키지에 들어가며, `frontend/src` 아래 파일은 빌드 입력입니다. 코드가 새로 `docs/`의 파일을 읽기 시작했는데 이 목록에 없으면 `scripts/check-ci-paths.py`(CI의 `release-reproducibility`)가 실패합니다.

문서만 바꾼 커밋에는 CI 패키지가 없으므로, 그 커밋에 태그를 붙이면 릴리스가 대체 경로로 빌드합니다(12~14분). 빠른 릴리스를 원하면 코드가 바뀐 커밋(버전을 올린 커밋)에 태그를 붙입니다. 브랜치 보호에서 CI job을 필수 검사로 지정한다면, CI가 돌지 않은 커밋의 검사가 "대기"로 남는다는 점을 함께 고려해야 합니다(지금은 지정하지 않음).

**같은 브랜치에 새로 push하면 앞선 실행은 취소됩니다**(`concurrency`). 기본 브랜치(릴리스 태그를 붙이는 곳)와 `main`은 예외로, 모든 커밋의 실행이 끝까지 돕니다. 그래서 기본 브랜치의 어느 커밋에 태그를 붙여도 그 커밋의 패키지가 있습니다. 다른 브랜치의 커밋에 태그를 붙였는데 그 실행이 뒤따른 push로 취소되었다면 릴리스는 대체 경로로 빌드합니다(느릴 뿐 실패하지 않습니다).

## 개발 서버에 CI 빌드 가져오기

이 개발 서버에서 릴리스 빌드는 처음부터 하면 20분쯤 걸립니다. CI가 같은 커밋으로 이미 만든 x86_64 패키지를 가져오면 됩니다.

```sh
export PATH=/workspace/opt/gh/bin:$PATH
scripts/dev-fetch-ci-build.sh claude/server-management-dashboard-RcgD9 /workspace/nabiman/tmp/ci-build
scripts/dev-fetch-ci-build.sh 3dd32b2 /workspace/nabiman/tmp/ci-build     # 커밋으로도
```

1. 인자를 커밋으로 바꿉니다(로컬 이름, 없으면 `origin/<이름>`). 체크아웃이 다른 커밋에 있거나 고친 파일이 있어도 됩니다. 비교는 그 커밋의 파일(`git archive`)로 합니다.
2. 그 커밋의 CI가 성공하기를 기다립니다(20초마다 진행 상황, 기본 최대 40분, `NABIMAN_CI_WAIT=초`로 변경). 릴리스와 같은 규칙으로 실행을 고릅니다(이 저장소, push, 같은 커밋).
3. `package-x86_64-unsigned`를 `gh`로 내려받아 `verify-ci-package.py`로 확인합니다(체크섬, manifest의 모든 파일, 버전, 그리고 실행 파일이 `--version`으로 답하는 커밋이 요청한 커밋인지).
4. `<out-dir>`(없거나 비어 있어야 함)에 `nabiman-server`, `nabiman-privileged-helper`, `nabiman-recovery`, `static/`만 풉니다.

**설치하거나 재시작하지 않고 `/workspace/nabiman/bin`도 건드리지 않습니다.** 배포는 `<out-dir>`에서 평소 절차대로 직접 합니다. CI가 실패했으면(실행 주소와 함께), 그 커밋의 실행이나 산출물이 없으면(문서만 바꾼 커밋, 14일 경과), `gh`가 로그인되어 있지 않으면 이유를 말하고 멈춥니다(종료 코드 1 또는 2).

급한 수정은 지금처럼 로컬에서 빌드해 배포해도 됩니다(`cd backend && cargo build --release --locked`, 또는 glibc 2.28용 `scripts/build-release-binaries.sh`). CI를 기다릴 수 없을 때, GitHub에 닿지 않을 때, 아직 push하지 않은 변경을 시험할 때가 그렇습니다. 그 뒤 push해서 CI가 같은 커밋을 확인하게 합니다.

## systemd 없이(컨테이너·supervisor)

systemd가 없는 곳(컨테이너, supervisor·s6·runit 아래)에서도 화면의 "지금 업데이트"와 "이전 버전으로 되돌리기"가 동작하게 하는 설치 형태입니다. 버전 폴더·`current`/`previous` 링크·서명 확인·데이터 스냅숏·정상 확인·자동 되돌리기는 위와 똑같고, 달라지는 것은 세 가지입니다: 경로를 운영자가 정하고(폴더 하나 아래에 모두), 재시작은 운영자가 적어 준 명령으로 하고, 업데이트 프로그램을 systemd unit 대신 **분리된 프로세스**로 시작합니다.

### 배치

```
PREFIX/releases/v1.0.3/          검증한 패키지 그대로
PREFIX/releases/dev-230dc32/     손으로 넣은 개발 빌드(있다면)
PREFIX/releases/current  -> v1.0.3      지금 쓰는 버전
PREFIX/releases/previous -> v1.0.2      되돌리기가 돌아갈 버전
PREFIX/current           -> releases/current
PREFIX/update.conf               배치 파일(아래)
PREFIX/release.pub               릴리스 서명 공개 키
PREFIX/update-state/             state.json, history.jsonl, lock, snapshots/, update.log
PREFIX/nabiman-update            손으로 업데이트할 때: current의 nabiman-update를 --conf와 함께 실행
PREFIX/nabiman-start.sh          시작 스크립트(한 번만 만들어 주고, 그 뒤로는 운영자의 것)
PREFIX/data/                     데이터 디렉터리(--data-dir로 다른 곳 지정 가능)
```

`nabiman-update`가 쓰는 것은 모두 `update.conf`에 적힌 폴더 안입니다. 컨테이너에서는 `PREFIX`(와 데이터 디렉터리)를 **볼륨으로** 붙입니다. 이미지 안에 두면 컨테이너를 다시 만들 때 업데이트한 버전이 사라집니다.

### update.conf

한 가지 파일이 배치를 정합니다. `nabiman-update --conf FILE`(또는 `NABIMAN_UPDATE_CONF=FILE`)과 서버(`update_conf` / `NABIMAN_UPDATE_CONF`)가 같은 파일을 읽습니다. 지정하지 않으면 둘 다 지금까지의 systemd 경로를 그대로 씁니다. 형식은 `KEY=값` 줄이고(`#` 주석, 값을 감싼 따옴표는 뺌, 변수 확장 없음), 경로는 절대 경로여야 합니다.

| 키 | 필수 | 뜻 |
|---|---|---|
| `LIB_DIR` | 예 | 버전 폴더와 `current`/`previous`가 있는 곳(`PREFIX/releases`) |
| `STATE_DIR` | 예 | 진행 상태·기록·잠금·스냅숏·`update.log` |
| `RESTART_CMD` | 예 | 서버를 재시작하는 셸 명령. **이전 프로세스가 끝난 뒤에 돌아와야** 합니다(`supervisorctl … restart nabiman`이 그렇습니다). 실패해도(새 버전이 바로 죽어 supervisor가 오류를 낸 경우) 업데이트는 멈추지 않고 정상 확인으로 판단합니다 |
| `HEALTH_URL` | 권장 | 정상 확인 주소(`http://127.0.0.1:포트`). 없으면 `CONFIG_DIR/nabiman.env`의 `NABIMAN_PORT`·`NABIMAN_LISTEN`, 그것도 없으면 8080 |
| `CONFIG_DIR` | 아니오 | `release.pub`(그리고 있다면 `nabiman.env`·`nabiman.toml`)이 있는 곳. 기본값은 이 파일이 있는 폴더 |
| `DATA_DIR` | 권장 | 업데이트 전에 스냅숏할 데이터 디렉터리. 없으면 `nabiman.env`의 `NABIMAN_DATA_DIR`, 그것도 없으면 `/var/lib/nabiman` |
| `MEC_DB` | 아니오 | `NABIMAN_MEC_DB`를 데이터 디렉터리 밖에 둔 경우 그 파일 |
| `BASE_URL` | 아니오 | 사내 미러(서버의 `update_base_url`과 같은 값을 적습니다) |
| `KEEP` | 아니오 | 남길 버전 수(기본 3, current·previous는 항상 남김) |
| `BIN_LINK_DIR` | 아니오 | 이 폴더에 `nabiman-server` 등의 링크를 current로 유지 |
| `STATIC_LINK` | 아니오 | 이 링크를 `current/static`으로 유지 |

systemd의 unit 이름(`NABIMAN_SERVICE`)은 이 형태에서 쓰지 않습니다. 이 파일은 "root로 무엇을 실행할지"를 정하므로, 서버는 **root 또는 나비맨을 실행하는 계정의 파일이고 다른 계정이 쓸 수 없을 때만** 읽습니다. 업데이트 프로그램(`LIB_DIR/current/packaging/nabiman-update`)도 같은 조건을 봅니다(아니면 단추가 꺼지고 `no_updater`로 이유를 표시).

### 설치

릴리스의 `install.sh`로(받기·서명 확인까지 한 번에, root 불필요):

```sh
curl -fsSLO https://github.com/matrixism-cmyk/NabiMan/releases/latest/download/install.sh
bash install.sh --layout managed --prefix /opt/nabiman --port 8080 \
  --restart-cmd 'supervisorctl -c /etc/supervisor/supervisord.conf restart nabiman'
```

또는 이미 검증해 푼 패키지에서 직접([받은 파일 직접 검증하기](#받은-파일-직접-검증하기)의 `--extract-to`):

```sh
./nabiman-verified/nabiman/packaging/nabiman-managed-setup --prefix /opt/nabiman --port 8080 \
  --restart-cmd 'supervisorctl -c /etc/supervisor/supervisord.conf restart nabiman' \
  --release-key nabiman-release.pub
```

`nabiman-managed-setup`은 위 배치를 만들고 시작 방법을 출력할 뿐, **아무것도 시작하거나 재시작하지 않고 systemd를 건드리지 않습니다.** 다시 실행해도 됩니다: 같은 패키지면 그대로, 다른 패키지면 버전이 하나 더해지고 `current`가 그쪽으로 바뀝니다. 이미 있는 `update.conf`와 `nabiman-start.sh`는 고치지 않습니다. 옵션은 `--help`에 있습니다(`--data-dir`, `--state-dir`, `--health-url`, `--base-url`, `--keep`, `--static-link`, `--bin-link-dir`, 개발 빌드용 `--name`).

시작 스크립트(`PREFIX/nabiman-start.sh`, 원본은 [`packaging/nabiman-managed-start.sh.example`](../../packaging/nabiman-managed-start.sh.example))는 설정을 export하고 `PREFIX/releases/current/nabiman-server`를 실행합니다. 꼭 있어야 하는 것은 두 줄입니다.

```sh
export NABIMAN_UPDATE_CONF=/opt/nabiman/update.conf
export NABIMAN_STATIC=/opt/nabiman/releases/current/static
exec /opt/nabiman/releases/current/nabiman-server
```

- **supervisor**: [`packaging/nabiman-supervisor.conf.example`](../../packaging/nabiman-supervisor.conf.example). `command=PREFIX/nabiman-start.sh`, `RESTART_CMD=supervisorctl -c … restart nabiman`. `stopasgroup`·`killasgroup`은 켜도 꺼도 됩니다(아래 "분리 실행"). `startsecs`를 0으로 두지는 마세요: 바로 죽는 버전을 "시작 실패"로 잡아야 합니다.
- **프로세스 관리자가 없는 컨테이너**: `PREFIX/nabiman-start.sh --loop`을 컨테이너의 명령으로 쓰고 `RESTART_CMD=PREFIX/nabiman-start.sh --restart`로 둡니다. 루프가 서버가 끝날 때마다 `current`를 다시 시작하고, `--restart`는 돌고 있는 서버를 멈춘 뒤 끝날 때까지 기다립니다. `docker run --init`(tini)과 함께 쓰기를 권합니다. **컨테이너 자체를 재시작하는 명령은 `RESTART_CMD`로 쓸 수 없습니다**: 업데이트 프로그램도 그 컨테이너 안에서 돌기 때문에 함께 죽어, 정상 확인과 자동 되돌리기를 하지 못합니다.
- **Dockerfile 사용자**: 저장소의 `Dockerfile`은 실행 파일을 이미지에 넣는 형태(`dev`로 표시, 업데이트는 새 이미지로)입니다. 화면에서 업데이트하려면 실행에 필요한 패키지(tmux, ssh, sshpass, socat, python3, curl, util-linux)만 넣은 이미지에 `PREFIX`와 데이터 디렉터리를 볼륨으로 붙이고, 처음 한 번 `install.sh --layout managed --prefix PREFIX …`를 실행한 뒤 `PREFIX/nabiman-start.sh --loop`(또는 supervisor)로 시작합니다.
- 첫 시작에는 관리자 초기 비밀번호가 필요합니다(`NABIMAN_PASSWORD`, 12자 이상. 시작 스크립트에 적지 말고 비밀 파일에서 읽어 넘깁니다).

### 업데이트와 되돌리기가 도는 방식

- 서버는 `update_conf`가 있고, 실행 파일이 `LIB_DIR/<폴더>/nabiman-server`이고, `LIB_DIR/current`가 **바로 그 폴더**를 가리키고, 그 안에 `packaging/nabiman-update`가 있으면 이 형태(`managed`)로 봅니다. systemd(`/run/systemd/system`)는 보지 않습니다. `current`가 다른 폴더를 가리키면(`current_elsewhere`) 단추를 끕니다: 그 상태로 업데이트하면 지금 도는 프로그램은 바뀌지 않기 때문입니다.
- **분리 실행**: "지금 업데이트"를 누르면 서버가 `LIB_DIR/current/packaging/nabiman-update --conf <update.conf> --version <버전>`(되돌리기는 `--rollback`)을 직접 시작합니다. 명령은 systemd 형태와 같은 함수(`privileged::system_ops::self_update_plan`)가 만들고, 요청에서 오는 값은 여전히 검증된 버전 하나뿐입니다. 시작할 때 새 세션(`setsid`)의 리더로 만들고, 표준 입력은 `/dev/null`, 출력은 `STATE_DIR/update.log`, 환경 변수는 `PATH`·`LC_ALL`만 넘깁니다. 그래서 업데이트 프로그램은 서버의 프로세스 그룹에도 터미널에도 속하지 않고, supervisor가 서버를(`stopasgroup`·`killasgroup`으로 그룹 전체를) 멈춰도 끝까지 돕니다. 터미널 세션을 쥔 tmux 서버도 원래 자기 세션에서 도는 데몬이라 재시작에 영향받지 않습니다.
- 서버가 root일 필요는 없습니다. `LIB_DIR`를 소유한 계정으로 서버를 실행하면 그 계정이 업데이트합니다(`nabiman-update --conf`도 root를 요구하지 않음). 동시 실행은 잠금(`STATE_DIR/lock`)과 화면의 "진행 중" 확인으로 막습니다.
- 정상 확인은 `HEALTH_URL`의 `GET /api/healthz`(없으면 `/`와 `/api/server/status`)입니다. systemd 형태처럼 "MainPID가 새 실행 파일인지"는 볼 수 없으므로, `RESTART_CMD`가 이전 프로세스가 끝나기 전에 돌아오면 이전 서버의 응답을 새 버전의 것으로 볼 수 있습니다.
- 손으로: `PREFIX/nabiman-update [--version vX.Y.Z | --archive FILE | --rollback | --list]`.

### 한계

- **서비스 모드(권한 도우미)는 없습니다.** 도우미는 systemd 서비스라서, 이 형태에서는 root 모드로만(서버 계정이 직접) 업데이트합니다. `run_mode = service`면 단추를 끄고 이유(`managed_service_mode`)를 표시합니다.
- 재시작을 맡길 프로세스 관리자(또는 `--loop`)가 있어야 합니다. `RESTART_CMD`가 없으면 `nabiman-update`는 받기 전에 멈춥니다.
- 정상 확인이 프로세스가 아니라 주소만 봅니다(위).
- 컨테이너를 다시 만들면 `PREFIX` 밖은 초기화됩니다. 볼륨이 아닌 곳에 설치했다면 업데이트도 함께 사라집니다.
- 시험: `scripts/test-nabiman-update.py`의 `test_configured_layout_without_systemd`(설치, `--loop`으로 실행, 업데이트, 자동 되돌리기, 손으로 되돌리기, 잠금, 스냅숏, 개발 빌드 → 릴리스), 백엔드의 `self_update_detached_tests`(시작한 프로세스의 그룹을 SIGTERM·SIGKILL로 죽여도 업데이트 프로그램이 끝까지 도는지), `managed_tests`.

### 개발 빌드와 함께 쓰기

릴리스가 아닌 빌드를 손으로 넣을 때도 배치를 깨지 않으려면 **버전 폴더로** 넣습니다. 풀어 둔 패키지(CI의 `package-x86_64-unsigned`를 푼 것)에서:

```sh
PREFIX/releases/current/packaging/nabiman-managed-setup --prefix PREFIX \
  --from-dir /path/to/nabiman --name dev-<커밋>
# 그리고 평소처럼 재시작 (setup은 재시작하지 않습니다)
```

`releases/dev-<커밋>/`이 생기고 `current`가 그쪽으로, `previous`가 직전 것으로 바뀝니다. 화면은 설치된 버전 목록에 `dev-<커밋>`을 보여 주고 "개발 빌드"로 표시합니다. 그 상태에서 더 새로운 릴리스가 나오면 단추로 설치할 수 있고(`previous`는 개발 빌드가 되어 "이전 버전으로 되돌리기"로 돌아올 수 있음), `nabiman-update`는 개발 빌드(`dev-*`)에서 릴리스로 갈 때 낮은 버전 검사(`--allow-downgrade`)를 하지 않습니다. 개발 빌드가 알리는 버전과 같은 번호의 릴리스로 바꾸려면(화면은 "최신"으로 보고 단추를 내지 않음) 명령으로 합니다: `PREFIX/nabiman-update --version v1.0.2`. 오래된 폴더는 `KEEP`개를 넘으면 다음 업데이트나 setup 때 지워집니다. 폴더에는 적어도 `nabiman-server`, `static/`, `VERSION`, `packaging/nabiman-update`가 있어야 하고, 스냅숏과 다음 업데이트의 서명 확인을 위해 `nabiman-recovery`와 `verify-release.py`도 있어야 합니다(패키지를 푼 폴더에는 모두 있습니다).

### 이 개발 서버(bebo)를 옮기는 순서

이 서버의 사실: Kubernetes 파드(systemd 없음, `/workspace`만 유지), supervisord가 root로 `/workspace/nabiman/bin/start-nabiman.sh`를 실행하고 그 스크립트가 `/workspace/nabiman/bin/nabiman-server`를 `exec`, 화면은 `/workspace/nabiman/static` → `deployments/<이름>/static`, 데이터 `/workspace/var/lib/nabiman`(설정 `nabiman.toml`도 거기), `127.0.0.1:18080`, 재시작은 `supervisorctl -c /workspace/etc/supervisor/supervisord.conf restart nabiman`. 서버가 root이므로 **배치의 파일은 root 소유여야** 합니다(아래 명령을 `sudo`로 실행하면 그렇게 됩니다. `nabi` 소유면 단추가 꺼지고 `no_updater`가 표시됩니다).

`<커밋>`은 이 기능이 들어 있는 빌드의 커밋, `PKG`는 그 CI 패키지를 푼 폴더(`/workspace/nabiman/ci-build-<커밋>/nabiman`)입니다.

1. **백업.** 시작 스크립트, 지금의 화면 링크, 데이터 스냅숏:
   ```sh
   sudo cp -a /workspace/nabiman/bin/start-nabiman.sh /workspace/nabiman/bin/start-nabiman.sh.pre-managed
   readlink /workspace/nabiman/static | sudo tee /workspace/nabiman/static.pre-managed.txt
   sudo install -d -m 700 /workspace/nabiman/pre-managed-snapshot
   sudo /workspace/nabiman/bin/nabiman-recovery snapshot /workspace/var/lib/nabiman /workspace/nabiman/pre-managed-snapshot
   ```
2. **배치 만들기**(아무것도 재시작하지 않음, 지금 도는 서버는 그대로):
   ```sh
   sudo bash PKG/packaging/nabiman-managed-setup --prefix /workspace/nabiman \
     --from-dir PKG --name dev-<커밋> \
     --restart-cmd 'supervisorctl -c /workspace/etc/supervisor/supervisord.conf restart nabiman' \
     --health-url http://127.0.0.1:18080 \
     --data-dir /workspace/var/lib/nabiman \
     --state-dir /workspace/nabiman/update-state \
     --release-key /workspace/nabiman/src/docs/release/nabiman-release.pub
   ```
   생기는 것: `/workspace/nabiman/releases/dev-<커밋>/`, `releases/current`, `current`, `update.conf`, `release.pub`, `update-state/`, `nabiman-update`, `nabiman-start.sh`(견본. 이 서버는 3번의 기존 스크립트를 계속 씁니다). `bin/`, `static`, `deployments/`는 건드리지 않습니다. `NABIMAN_MEC_DB`를 데이터 디렉터리 밖에 두었다면 `update.conf`에 `MEC_DB=<그 파일>`을 한 줄 더합니다. 사내 미러를 쓰지 않으므로 `BASE_URL`은 적지 않습니다.
3. **시작 스크립트 고치기.** `/workspace/nabiman/bin/start-nabiman.sh`에서 세 줄만 바꾸고 나머지(포트, 데이터 디렉터리, `PATH`, 그 밖의 export)는 그대로 둡니다:
   ```sh
   export NABIMAN_UPDATE_CONF=/workspace/nabiman/update.conf          # 추가
   export NABIMAN_STATIC=/workspace/nabiman/releases/current/static   # 전: /workspace/nabiman/static
   exec /workspace/nabiman/releases/current/nabiman-server            # 전: exec /workspace/nabiman/bin/nabiman-server
   ```
   고친 뒤의 모양(이 서버의 다른 export는 생략):
   ```sh
   #!/bin/bash
   export PATH=…                                   # 지금 그대로 (tmux 3.8, /workspace/opt/bin)
   export NABIMAN_PORT=18080
   export NABIMAN_DATA_DIR=/workspace/var/lib/nabiman
   export NABIMAN_SERIAL_GROUP=nabi
   export NABIMAN_UPDATE_CONF=/workspace/nabiman/update.conf
   export NABIMAN_STATIC=/workspace/nabiman/releases/current/static
   exec /workspace/nabiman/releases/current/nabiman-server
   ```
   supervisor 설정(`[program:nabiman]`)은 고칠 것이 없습니다(`startsecs=5`라 바로 죽는 버전은 시작 실패로 잡힙니다).
4. **재시작**: `supervisorctl -c /workspace/etc/supervisor/supervisord.conf restart nabiman`. 열려 있는 터미널 세션은 평소 재시작처럼 유지됩니다.
5. **확인.** 시스템 → 나비맨 업데이트에서 설치 형태가 "패키지 설치(systemd 없이: 컨테이너·supervisor)", 설치 위치가 `/workspace/nabiman/releases`, 설치된 버전에 `dev-<커밋>`(현재), 그리고 "개발 빌드" 표시가 보여야 합니다. `GET /api/system/update`의 `install.mode`가 `managed`, `apply.blockers`에 `no_updater`·`settings`가 없어야 합니다. "지금 확인"을 눌러 색인 확인이 되는지 봅니다.
6. **명령으로도 확인**: `sudo /workspace/nabiman/nabiman-update --list`가 `dev-<커밋> (current)`를 보여 주면 배치를 제대로 읽는 것입니다(아무것도 바꾸지 않음). 실제 업데이트는 다음 릴리스가 나왔을 때 단추로 합니다. 그 전에 재시작 명령까지 시험해 보려면 개발 빌드를 한 번 더 넣은 뒤(아래) `sudo /workspace/nabiman/nabiman-update --rollback`을 해 봅니다(직전 폴더로 바꾸고, 재시작하고, 정상 확인까지 함).

**그 뒤의 개발 빌드 배포.** `bin/nabiman-server`와 `static` 링크를 바꾸는 대신:
```sh
sudo /workspace/nabiman/releases/current/packaging/nabiman-managed-setup --prefix /workspace/nabiman --from-dir PKG --name dev-<커밋>
supervisorctl -c /workspace/etc/supervisor/supervisord.conf restart nabiman
```
화면만 바꾼 배포도 같은 방법입니다(실행 파일·`packaging/`·`verify-release.py`·`nabiman-recovery`는 직전 폴더에서 복사하고 `static/`만 바꾼 폴더를 `--from-dir`로). 되돌리려면 `sudo /workspace/nabiman/nabiman-update --rollback`(재시작과 정상 확인까지 함). 화면에는 개발 빌드가 알리는 버전(`Cargo.toml`의 버전)과 최신 릴리스가 같으면 "최신"과 "개발 빌드" 표시만, 더 새로운 릴리스가 있으면 "지금 업데이트"가 나오고, 누르면 릴리스가 `releases/vX.Y.Z/`로 설치되어 개발 빌드를 대신합니다(개발 빌드는 `previous`로 남음). `releases/`에는 `KEEP`(기본 3)개와 current·previous만 남으므로, 하루에 여러 번 배포해도 쌓이지 않습니다. 더 남기려면 `update.conf`에 `KEEP=10`.

**옮긴 것을 되돌리기.** 시작 스크립트를 되돌리고 재시작하면 전과 똑같습니다(`bin/nabiman-server`와 `static` 링크는 그대로 있으므로):
```sh
sudo cp -a /workspace/nabiman/bin/start-nabiman.sh.pre-managed /workspace/nabiman/bin/start-nabiman.sh
supervisorctl -c /workspace/etc/supervisor/supervisord.conf restart nabiman
```
화면은 다시 "개발 서버: 직접 배포"가 됩니다. `releases/`, `update.conf`, `release.pub`, `update-state/`, `current`, `nabiman-update`, `nabiman-start.sh`는 남겨도 해가 없고, 지우려면 그것들만 지웁니다. 데이터는 이 과정에서 바뀌지 않으므로 1번의 스냅숏은 만일을 위한 것입니다.

## 개발 서버의 지난 배포 정리

이 개발 서버(`/workspace/nabiman`)는 `deployments/<이름>/`과 `bin/*.bak.*`, `static.bak.*`에 배포마다 사본을 남겨 왔습니다. `scripts/prune-deployments.sh`가 종류별로 최근 N개만 남기고 나머지를 보여 줍니다.

```sh
scripts/prune-deployments.sh --keep 5 --dry-run   # 목록과 크기만(기본 동작)
scripts/prune-deployments.sh --keep 5 --apply     # 실제 삭제: 서버 관리자의 승인 후에만
```

`static` 링크가 가리키는 배포와 그 `static.previous`(한 단계 되돌리기), 실행 중인 nabiman 프로세스가 쓰는 파일, `bin/`의 `.bak.`이 아닌 파일은 개수와 관계없이 지우지 않습니다. 컷오버 전 인증·데이터 사본(`cutover.auth`, `data.before`)을 담은 배포는 목록에 따로 표시합니다.
