# 변경 기록

이 파일은 [Keep a Changelog](https://keepachangelog.com/ko/1.1.0/) 형식을 따르고,
버전은 [유의적 버전(SemVer)](https://semver.org/lang/ko/)을 따릅니다.

- 버전은 `MAJOR.MINOR.PATCH`입니다. 호환되지 않는 API·설정·저장 형식 변경은 MAJOR,
  호환되는 기능 추가는 MINOR, 버그 수정만 있으면 PATCH를 올립니다.
- 배포는 `vX.Y.Z` 태그로 합니다. 태그를 올리면 `.github/workflows/release.yml`이 그 커밋으로 CI가 이미
  빌드·시험한 `nabiman-linux-x86_64.tar.gz`·`nabiman-linux-aarch64.tar.gz`(체크섬·SBOM·라이선스 목록 포함)를
  다시 확인하고 minisign으로 서명해 릴리스에 붙입니다(CI 패키지가 없으면 그 자리에서 테스트·빌드합니다).
  절차는 [docs/release/README.md](docs/release/README.md).
- 태그 전에 `backend/Cargo.toml`과 `frontend/package.json`의 `version`을 같은 값으로 올리고,
  아래 `Unreleased` 항목을 그 버전 제목(`## [X.Y.Z] - 날짜`)으로 옮깁니다. 그 항목이 릴리스 노트가 됩니다
  (`scripts/release-notes.py vX.Y.Z`). 태그와 버전이 다르거나 그 항목이 없으면 릴리스는 시작하자마자 실패합니다.
- 실행 중인 서버의 버전과 빌드 커밋은 **진단 → 실행 중인 서버 버전**
  (`GET /api/diagnostics/runtime`)에서 확인합니다.

## [Unreleased]

## [1.1.0] - 2026-12-04

### 추가
- **모듈**(최고관리자 → 모듈): 기능 묶음 11개(MEC 관제, 서버실 랙, VM 콘솔, 문서 미리보기, 받아쓰기·음성, 세션 녹화,
  시리얼 브리지, Claude 오케스트레이션, 공개 API, 알림 규칙, 서버 관리)를 모듈마다 꺼짐 / 켜짐 / 사용자 선택으로 정합니다.
  꺼진 모듈은 메뉴와 화면에서 사라지고, 그 API는 404 `MODULE_DISABLED`로 답하며, 뒤에서 도는 수집 작업도 멈춥니다(재시작 없이
  반영, 쓰고 있던 연결은 끊지 않음). 모듈마다 상태(동작 중·설정 필요·부가 프로그램 없음)와 이유를 보여 줍니다.
  업그레이드한 서버는 모두 켜진 채로 시작하고, 새로 설치한 서버는 MEC 관제와 서버실 랙이 꺼진 채로 시작합니다.
  설정 `modules_off`로 화면에서 켤 수 없게 잠글 수 있습니다. 예전 버전으로 되돌리면 꺼 둔 모듈이 다시 켜집니다.
- **내 화면**(머리줄): 최고관리자가 "사용자 선택"으로 둔 모듈을 사용자가 자기 화면에서 켜고 끕니다.
- **업데이트 설치 화면**: 받기 → 서명 확인 → 데이터 백업 → 교체 → 재시작 → 정상 확인을 단계별 연출로 보여 주고,
  끝나면 "확인" 하나로 화면을 새로 고칩니다. 실패하거나 스스로 되돌아간 경우에는 멈춘 단계와 지금 버전을 알려 줍니다.
- **systemd 없는 설치에서도 화면으로 업데이트**: 컨테이너나 supervisor 아래에서 도는 나비맨도 시스템 → 나비맨 업데이트의
  "지금 업데이트"와 "이전 버전으로 되돌리기"를 쓸 수 있습니다. `install.sh --layout managed --prefix DIR --restart-cmd '…'`
  (또는 패키지의 `packaging/nabiman-managed-setup`)이 폴더 하나 아래에 버전 폴더와 `update.conf`를 만들고, 서버는
  `NABIMAN_UPDATE_CONF`(`update_conf`)로 그 배치를 읽습니다. `nabiman-update --conf`가 같은 파일의 재시작 명령으로 재시작하고,
  정상 확인·자동 되돌리기·데이터 스냅숏은 그대로입니다. 방법: [docs/release/README.md](docs/release/README.md)의 「systemd 없이」.
- 업데이트 화면이 **개발 빌드**(릴리스가 아닌 빌드)를 표시합니다. 더 새로운 릴리스가 있으면 설치할 수 있고, 확인 창이
  개발 빌드가 릴리스로 바뀐다고 알려 줍니다.

### 수정
- 터미널·원격 콘솔·시리얼·음성 입력 연결을 서버가 끊을 때(계정 삭제, 권한 회수, 로그아웃, 시간 한도) 닫기 신호를 두 번 보내는 일이
  있었습니다. 서버가 잠깐 바쁜 직후에만 생겼고, 브라우저는 이것을 "연결 끊김(1006)"으로 받아 "접근이 회수되었습니다"를
  보여 주는 대신 다시 연결을 시도했습니다(계정 삭제·권한 회수라면 다시 연결은 거부되므로 접근이 이어지지는 않았습니다). 이제 한 번만 보냅니다.
- `nabiman-update`: 재시작 명령이 실패해도(새 버전이 바로 종료해 프로세스 관리자가 오류를 낸 경우) 멈추지 않고 정상 확인으로
  판단해, 이전 버전으로 스스로 되돌립니다. 개발 빌드(`dev-…`)나 이관된 설치(`legacy-…`)에서 릴리스로 올릴 때
  `--allow-downgrade`를 요구하지 않습니다.
- 호스트 명령(`docker info`, `systemctl`, `journalctl`, `iptables` 등)이 느릴 때 서버 전체가 멈칫하던 문제를 고쳤습니다.
  이 명령들을 HTTP 작업 스레드에서 직접 실행하고 기다려서, 그동안 같은 스레드의 다른 요청이 멈추고 새 연결은 빈
  `408` 응답을 받았습니다(로그인 화면의 "Unexpected end of JSON input"). 이제 컨테이너·메일·방화벽·IP 차단·서비스·
  로그·디스크·네트워크·로그인 세션·설정 관리·트래픽·알림 시험·OAuth 로그인의 명령은 모두 별도 스레드에서 제한 시간을
  두고 실행하며, 시간이 지나면 명령을 중단하고 그 사실을 오류로 알립니다.
- 화면을 열 때마다 묻는 설치 여부 확인(`/api/containers|mail|database|dns/available`)은 3초 안에 답이 없으면
  "없음"으로 답하고(응답의 `message`에 이유), 여러 화면이 동시에 물어도 명령은 한 번만 실행하며 답을 30초 동안 기억합니다.
  Docker나 메일·DB 서버를 방금 켰다면 메뉴에 나타나기까지 최대 30초가 걸릴 수 있습니다.

## [1.0.2] - 2026-12-04

### 수정
- `install.sh`: 소스에서 빌드해 쓰던 서버(또는 예전 서비스 유닛) 위에 설치하면 새 유닛을 쓴 뒤에도 예전 실행 파일이
  계속 돌던 문제를 고쳤습니다. 설치가 끝나면 설치한 릴리스로 다시 시작합니다(root 모드).

## [1.0.1] - 2026-12-02

### 추가
- **시스템 → 나비맨 업데이트**(최고관리자): 새 버전을 하루에 한 번 확인해 화면 위쪽에 알리고, 변경 내역을 보여 줍니다.
  패키지로 설치한 서버에서는 "지금 업데이트"로 설치하고 "이전 버전으로 되돌리기"로 돌아갑니다.
  진행 단계와 재시작 중 "다시 연결하는 중", 결과, 업데이트 기록을 보여 줍니다. 서명이 확인된 릴리스만 표시하고 설치합니다
  ([docs/release/README.md](docs/release/README.md)).
- 릴리스에 서명된 `release-index.json`(버전, 패키지 체크섬, 데이터 형식 번호, 변경 내역)이 함께 붙습니다.
- `nabiman-update`: 단계마다 진행 상태를 기록하고(`/var/lib/nabiman-update/state.json`), 한 번에 하나만 실행하며,
  교체하기 전에 데이터 스냅숏을 만듭니다(최근 2개 보관, `--no-snapshot`으로 생략).
- 설정 `update_check`, `update_base_url`(사내 미러), `update_repo`, `update_snapshot_keep`
  ([docs/operations/configuration.md](docs/operations/configuration.md)).

### 수정
- 릴리스 실행 파일이 glibc 2.28 이상인 배포판(Ubuntu 20.04·22.04, RHEL/Rocky 8·9 등)에서 실행됩니다.
  `v1.0.0`은 glibc 2.38이 필요해 Ubuntu 24.04보다 오래된 배포판에서 실행되지 않았습니다.

## [1.0.0] - 2026-12-01

첫 릴리스입니다. 지금까지의 주요 기능을 묶어 정리합니다.

### 추가
- **서버 관리**: 상태·리소스 차트, 프로세스·서비스·패키지·디스크·스왑, 방화벽·IP 차단,
  cron, 로그, 컨테이너, DNS·가상 호스트·SSL, 메일·데이터베이스, 백업(암호화·예약), 알림 규칙.
- **계정과 보안**: 다중 사용자와 역할, 소속(tenant)별 정책, 2단계 인증(TOTP·복구 코드·필수 정책),
  LDAP·OAuth/SSO, 로그인 세션 관리, API 키(`nbm_` 범위 키), 감사 로그와 외부 전달, 라이선스.
- **패스키 로그인**: 지문·얼굴·기기 PIN으로 사용자 이름 없이 로그인합니다. 패스키만으로 로그인이 끝나고
  (인증 앱 번호를 다시 묻지 않음) 비밀번호 로그인은 그대로 남습니다. 2단계 인증 화면에서 현재 비밀번호를
  확인한 뒤 등록·삭제하고, 이름을 바꿀 수 있습니다. `public_origin`(`NABIMAN_PUBLIC_ORIGIN`)을 설정해야
  켜집니다 ([docs/operations/configuration.md](docs/operations/configuration.md)).
- **원격 작업 공간**: 저장된 서버·로컬 셸·임시 접속(SSH/Telnet)을 한 화면에서 다루고,
  구식 OpenSSH 서버와 SSH 인증서 로그인, 원격 전용 회원 등급을 지원합니다.
- **웹 터미널**: tmux 기반 세션 유지·재접속, 스크롤백·화면 복원, 세션별 설정과 이름,
  공유 링크(만료·비밀번호·읽기 전용), 세션 녹화·감사 재생, iPhone/iPad 한글 입력, 휴대폰 키 줄.
- **파일**: 터미널 옆 SFTP/FTPS 파일 패널(끌어 놓기, 폴더 저장, 권한·소유자 변경),
  PDF·Office·한글(hwp/hwpx)·이미지·동영상 미리보기, 서버 파일 공유 링크.
- **VM 콘솔**: KubeVirt VM의 VNC 콘솔과 guacd 기반 RDP 콘솔(클립보드·드라이브·받아쓰기).
- **시리얼 브리지**: 브라우저의 USB 시리얼 장치(ESP32 등)를 서버 세션에 연결, 별도 창 모니터.
- **음성 받아쓰기**: 터미널·VM에 말로 입력하고 마지막 답을 읽어 주는 기능.
- **Claude Code 연동**: 세션 안의 Claude 주소·작업 상태·모델 표시, 연결된 서버의 Claude 세션,
  작업 지시 화살표, 2D/3D 세션 그래프와 작업 지도(네트워크 토폴로지·서버 정보·로그인 공격 현황).
- **MEC 대시보드**: 실시간 NOC 화면, 테넌트·노드·GPU·저장소·방화벽 관리.
- **서버실 랙**(MEC 메뉴): 랙 실장도 파일대로 랙과 장비를 그리고, 노드·GPU 운영 상태를 Prometheus에서 가져와
  한눈에 보여 줍니다. 읽기 전용이며 `rack_layout_file`·`rack_prometheus_url` 설정이 있어야 켜집니다.
  노드가 아닌 장비(스위치·방화벽 등)도 관리 주소가 있으면 응답하는지 확인해 보여 줍니다(Prometheus 프로브, 없으면 서버에서
  30초에 한 번 ping 또는 TCP 연결).
- **MEC, 연결되지 않은 연동**: Rancher·AXGATE·Harbor가 설정되지 않아도 MEC 화면은 Kubernetes에서 볼 수 있는 것을
  보여 주고, 빠진 부분에는 어느 시스템이 연결되지 않았는지와 MEC 설정으로 가는 링크를 보여 줍니다(응답 본문을 그대로 찍지 않음).
  클러스터를 읽기 전용으로 연결한 설치에서는 제목 옆에 "읽기 전용 연결"을 표시하고 변경 버튼을 끕니다.
- **화면**: 한국어·영어·일본어, 테마, 집중 모드.
- 실행 중인 서버가 자신이 빌드된 git 커밋을 알려 줍니다(`git_commit`).

- **릴리스·설치·업데이트** ([docs/release/README.md](docs/release/README.md)):
  - 릴리스 산출물 전체를 minisign으로 서명합니다. `install.sh`는 공개 키와 검증 코드를 품고 있어
    서명이 없거나 맞지 않는 패키지를 설치하지 않습니다(`--insecure-skip-verify`로만 생략).
    `verify-release.py`도 서명을 확인합니다(`--public-key-file`, `--require-signature`).
  - aarch64(arm64) 패키지를 함께 만듭니다.
  - `nabiman-update`: 서명된 릴리스를 버전별 디렉터리(`/usr/local/lib/nabiman/<버전>`)에 나란히 설치하고,
    재시작 후 상태를 확인해 실패하면 자동으로 이전 버전으로 되돌립니다. `--rollback`, `--list`, 최근 3개 보관.
  - 패키지에 `LICENSE`, `NOTICE`, `THIRD_PARTY_LICENSES.md`가 들어가고, 허용 목록 밖 라이선스의 의존성이
    있으면 릴리스가 실패합니다.
  - `install.sh`가 tmux·ssh·sshpass·socat 등 필요한 패키지를 확인하고 배포판별 설치 명령을 알려 줍니다
    (`--install-deps`로 설치). root helper도 설치합니다. `--version`, `--base-url`, `--archive`(오프라인 설치).
  - 개발 서버 정리용 `scripts/prune-deployments.sh`(기본은 목록만).

### 변경
- 설치 위치를 하나로 맞췄습니다: `/usr/local/bin`, `/usr/local/share/nabiman/static`, `/var/lib/nabiman`,
  `/etc/nabiman`. 문서의 `/opt/nabiman` 예시와 컨테이너 이미지도 같은 위치를 씁니다.
- systemd unit에 `KillMode=process`를 넣어 재시작·업데이트 때 터미널(tmux) 세션이 끊기지 않습니다.
  root로 도는 동안 서버 관리를 막는 샌드박스 옵션은 이유와 함께 빼 두었습니다(Phase 4에서 비root 전환).
- 빌드 커밋을 `NABIMAN_GIT_COMMIT` 빌드 환경 변수로 줄 수 있습니다(Docker `--build-arg`, 릴리스 CI).
  git 없이 빌드한 뒤 `unknown`이 남아 있던 문제를 고쳤습니다.
- Makefile·Dockerfile도 `--locked`로 빌드하고, Docker 기반 이미지를 digest로 고정했습니다(Rust 1.97.1).
- 400줄 제한을 넘던 소스 파일을 기능 단위 모듈로 나눴습니다(동작 변화 없음).

### 보안
- 릴리스 전 의존성 점검(`cargo deny`, `npm audit`)에서 나온 취약점 권고를 정리했습니다. actix-web 4.20·actix-http 3.22
  (요청 경계·압축 해제 한도), actix-files 0.7, rustls 0.23.46, russh 0.65, rusqlite 0.43(SQLite 3.54 이상), tokio 1.54 등으로
  올렸고, 올릴 수 없는 항목은 영향받는 코드가 릴리스 바이너리에 없다는 근거와 함께 `backend/deny.toml`과
  [docs/security/dependencies.md](docs/security/dependencies.md)에 적었습니다.
- 복구 묶음 검증(`nabiman-recovery`, `management-recovery.py`)이 서버 레코드에 묶여 저장된 비밀번호(v2 형식)도
  `secret.key`로 풀리는지 확인합니다. 지금까지는 예전 형식(v1)만 확인해, 키가 맞지 않는 묶음을 걸러 내지 못했습니다.

### 수정
- tmux 3.8보다 낮은 버전(3.5a와 Ubuntu 26.04의 3.6에서 확인, 3.2a는 해당 없음)에서 NabiMan의 tmux 설정이 통째로 적용되지 않고
  새 터미널마다 `unknown command: new-pane` 오류가 먼저 뜨던 문제를 고쳤습니다. tmux 3.8에만 있는 Ctrl+끌기(떠 있는 pane)와
  오른쪽 클릭 메뉴는 3.8 이상에서만 읽고, 그보다 낮은 tmux는 자체 메뉴를 그대로 쓰며 나머지 설정(마우스·복사·스크롤백)은 모두 적용됩니다.
