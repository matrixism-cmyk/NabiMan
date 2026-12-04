# 설치 환경 설정

나비맨은 어느 서버에 설치해도 같은 방식으로 동작해야 합니다. 이 문서는 설치마다 달라지는 값을 어디에 어떻게 적는지, 각 설정의 기본값이 무엇인지, 그리고 예전에 코드에 박혀 있던 "이 서버만의 값"(경로, 도메인, IP 대역, 계정)을 어떤 설정으로 바꿨는지 정리합니다.

## 설정 파일

설정은 **환경 변수**(`NABIMAN_*`)와 **설정 파일** 하나로 합니다. 둘 다 선택입니다. 아무것도 정하지 않아도 새 서버에서 안전한 기본값으로 동작합니다.

### 위치

서버가 시작할 때 아래 순서로 처음 찾은 파일 **하나만** 읽습니다.

1. `NABIMAN_CONFIG` 환경 변수가 가리키는 파일. 값이 비어 있거나 `none`이면 설정 파일을 읽지 않습니다. 가리킨 파일이 없으면 서버가 시작하지 않습니다(오타를 조용히 넘기지 않기 위해서).
2. `/etc/nabiman/nabiman.toml`
3. `데이터 디렉터리/nabiman.toml` (기본 `/var/lib/nabiman/nabiman.toml`). 컨테이너처럼 `/etc`가 다시 시작할 때 초기화되는 곳에서는 이 위치를 씁니다.

### 우선순위

**환경 변수 > 설정 파일 > 기본값** 입니다. 같은 설정이 환경 변수와 파일에 모두 있으면 환경 변수가 이깁니다. 그래서 systemd `Environment=`나 시작 스크립트에서 쓰던 기존 환경 변수는 이름 그대로 계속 동작합니다.

동작 방식: 시작하자마자(스레드가 하나뿐일 때) 파일을 읽고, 환경에 아직 없는 설정만 프로세스 환경에 넣습니다. 그 뒤로는 모든 코드가 환경 변수를 읽으므로 파일에 적은 값과 환경 변수로 준 값이 똑같이 취급됩니다. 서버가 실행하는 프로그램(셸 등)도 이 환경을 물려받으므로 **비밀번호·토큰 같은 비밀은 설정 파일에 적지 말고** 각자의 비밀 파일 설정(`NABIMAN_SECRET_KEY_FILE`, `NABIMAN_DNS_DB_DEFAULTS_FILE` 등)을 쓰세요.

### 형식

TOML입니다. 키 이름이 곧 환경 변수 이름입니다.

- `port = 18080` → `NABIMAN_PORT`
- 표(table) 안의 키는 `_`로 이어 붙입니다: `[dictation]` 아래 `url = "…"` → `NABIMAN_DICTATION_URL`, `[mec] lb_pools = "…"` → `NABIMAN_MEC_LB_POOLS`
- `-`는 `_`로 바뀝니다: `trusted-proxies` → `NABIMAN_TRUSTED_PROXIES`
- 이미 `NABIMAN_`으로 시작하는 대문자 키는 그대로 씁니다: `NABIMAN_HSTS = true`
- 값: 문자열, 숫자, 참/거짓. 목록(`["a", "b"]`)은 쉼표로 이어 붙인 값이 됩니다(항목 안에 쉼표 금지).

예시 파일: [`nabiman.example.toml`](nabiman.example.toml).

### 지켜야 할 것

- 파일은 root(또는 서버를 실행하는 계정)의 소유여야 하고, 그룹·다른 사용자가 쓸 수 없어야 합니다(`chmod 644` 또는 `600`). 이 파일은 서버가 실행할 프로그램 경로를 정하므로, 다른 사람이 고칠 수 있으면 서버가 시작을 거부합니다.
- 문법 오류, 같은 설정 두 번, 목록 안의 표처럼 읽을 수 없는 내용이 있으면 서버가 이유를 출력하고 시작하지 않습니다.
- `NABIMAN_CONFIG`는 파일 안에 쓸 수 없습니다. 데이터 디렉터리 안의 파일에는 `NABIMAN_DATA_DIR`도 쓸 수 없습니다.
- 나비맨이 모르는 이름(오타일 가능성)은 시작 로그에 경고로 남고, 값은 그대로 환경에 들어갑니다.
- 시작 로그에 `Settings: <파일> (N from the file, M overridden by the environment)` 한 줄이 남습니다. `GET /api/diagnostics/runtime`의 `settings`에도 파일 위치와 **이름만**(값 없음) 나옵니다.

## 설정 목록

"파일 키"는 설정 파일에 쓰는 이름입니다(최상위 키로 쓸 때). 같은 설정을 환경 변수로 주면 파일보다 우선합니다.

### 위치와 기본

| 파일 키 | 환경 변수 | 기본값 | 하는 일 |
|---|---|---|---|
| — | `NABIMAN_CONFIG` | `/etc/nabiman/nabiman.toml`, 없으면 `데이터 디렉터리/nabiman.toml` | 읽을 설정 파일. 환경 변수로만 지정 |
| `data_dir` | `NABIMAN_DATA_DIR` | `/var/lib/nabiman` | 데이터 디렉터리([데이터와 백업](data-and-backup.md)) |
| `static` | `NABIMAN_STATIC` | `./static` | 웹 화면(빌드한 프런트엔드) 폴더 |
| `listen` | `NABIMAN_LISTEN` | `127.0.0.1:<port>` | 서버가 듣는 주소. `127.0.0.1:18080`, `[::1]:8080`, 주소만(`0.0.0.0` → 포트는 `NABIMAN_PORT`), `localhost`. 기본은 루프백뿐이라 같은 서버의 TLS 프록시(nginx 등)를 거쳐야 닿습니다. 다른 서버에서 바로 닿게 하려면 `0.0.0.0`을 **명시**해야 하고, 그때 시작 로그에 경고가 남습니다(나비맨은 평문 HTTP). 호스트 이름(`localhost` 말고)이나 읽을 수 없는 값이면 서버가 시작하지 않습니다 |
| `port` | `NABIMAN_PORT` | `8080` | 서버가 듣는 포트. `listen`에 포트가 없을 때 씁니다(둘 다 포트를 주면 `listen`의 포트) |
| `secret_key_file` | `NABIMAN_SECRET_KEY_FILE` | `데이터 디렉터리/secret.key` | 저장 비밀번호 암호화 키 파일 |
| `helper_socket` | `NABIMAN_HELPER_SOCKET` | `/run/nabiman-helper/control.sock` | 권한 도우미 소켓 |
| `run_mode` | `NABIMAN_RUN_MODE` | `root` | `root`: API가 root로 root 작업을 직접 합니다(지금까지와 같음). `service`: API는 권한 없는 계정(`nabiman`)으로 돌고, 서비스 제어·방화벽·패키지 업데이트는 root 도우미가 하며, 그 밖에 root가 필요한 기능은 503과 이유로 답합니다(`GET /api/diagnostics/runtime`의 `privileges`). `service`인데 root로 시작하면 서버가 시작하지 않습니다. [권한 목록](../security/privilege-inventory.md) |
| `claude_socket` | `NABIMAN_CLAUDE_SOCKET` | `/run/nabiman/claude.sock` | Claude 세션 지휘 소켓 |
| `license_public_keys_file` | `NABIMAN_LICENSE_PUBLIC_KEYS_FILE` | `/etc/nabiman/license-public-keys.json` | 라이선스 서명 공개키 |

### 로그인과 웹

| 파일 키 | 환경 변수 | 기본값 | 하는 일 |
|---|---|---|---|
| — (비밀) | `NABIMAN_PASSWORD` | 없음 | 첫 관리자 비밀번호. 비밀이므로 파일에 쓰지 말고 시작 스크립트가 비밀 파일에서 읽어 넘기세요 |
| `api_tokens_disabled` | `NABIMAN_API_TOKENS_DISABLED` | 꺼짐 | `1`이면 공개 API 키 로그인 중지 |
| `cors_origins` | `NABIMAN_CORS_ORIGINS` | 없음(CORS 끔) | 다른 출처에서 API를 부를 수 있게 할 출처 목록 |
| `public_origin` | `NABIMAN_PUBLIC_ORIGIN` | 없음(패스키 꺼짐) | 사람들이 브라우저로 여는 주소(`https://man.example.com`). 패스키 로그인이 이 주소에 묶입니다. 아래 "패스키" 참고 |
| `trusted_proxies` | `NABIMAN_TRUSTED_PROXIES` | `127.0.0.1,::1` | `X-Forwarded-*`를 믿을 프록시 주소 |
| `csp` | `NABIMAN_CSP` | 내장 정책 | `off`면 CSP를 보내지 않음, 다른 값이면 그 값으로 바꿈 |
| `hsts` | `NABIMAN_HSTS` | 신뢰 프록시가 HTTPS라고 할 때만 | `true` 항상, `false` 보내지 않음 |
| `product_name` | `NABIMAN_PRODUCT_NAME` | `NabiMan` | 브라우저 탭 제목(`GET /api/branding`) |
| `feedback_origin` | `NABIMAN_FEEDBACK_ORIGIN` | 없음(위젯 꺼짐) | 개선 리포트 위젯 패널의 출처(`https://…`). CSP `frame-src`에 이 출처만 더함 |
| `feedback_site` | `NABIMAN_FEEDBACK_SITE` | 없음(위젯 꺼짐) | 그 서비스에서 이 사이트의 id. 출처와 둘 다 있어야 위젯이 켜짐 |
| `feedback_script` | `NABIMAN_FEEDBACK_SCRIPT` | `/fixhub-admin.js`(내장 런처) | 위젯 런처 스크립트 주소. 다른 출처면 그 출처를 CSP `script-src`에 더함 |
| `noc_contact` | `NABIMAN_NOC_CONTACT` | 없음(표시 안 함) | MEC NOC 화면 경보 띠에 보이는 당직 연락처 |

#### 패스키

패스키(지문·얼굴·기기 PIN으로 로그인)는 사이트 주소에 묶입니다. NabiMan은 그 주소를 요청의 `Host` 헤더에서
짐작하지 않고 `public_origin`(`NABIMAN_PUBLIC_ORIGIN`)에서만 읽습니다.

- 설정하지 않으면 패스키는 꺼져 있습니다. 로그인 화면의 "패스키로 로그인"과 보안 설정의 등록 버튼은 설정이 필요하다고 알려 줍니다. 비밀번호 로그인은 그대로입니다.
- 값은 사람들이 브라우저 주소창에서 보는 출처입니다. nginx 같은 프록시 뒤에 있어도 프록시의 공개 주소를 씁니다: `public_origin = "https://man.example.com"`. 경로나 끝의 `/` 없이 씁니다.
- 첫 번째 출처의 호스트 이름이 패스키의 소속(RP ID)이 됩니다. 이 이름을 바꾸면 이미 등록한 패스키는 쓸 수 없게 됩니다.
- 여러 주소로 접속한다면 쉼표로 이어 씁니다. 두 번째부터는 첫 번째와 같은 이름이거나 그 하위 도메인이어야 합니다: `"https://example.com, https://man.example.com"`.
- `https`만 됩니다. 시험할 때는 `http://localhost:18080`처럼 `localhost`에 한해 `http`를 받습니다. IP 주소(`http://127.0.0.1:18080`)는 브라우저가 패스키를 허용하지 않아 받지 않습니다.
- 잘못된 값이면 서버는 그대로 뜨고 패스키만 꺼집니다. 이유는 시작 로그(`passkeys`)와 최고관리자의 보안 설정 화면에 나옵니다.

### 한도

| 파일 키 | 환경 변수 | 기본값 | 하는 일 |
|---|---|---|---|
| `upload_max_mb` | `NABIMAN_UPLOAD_MAX_MB` | `10240` | 업로드 한 건의 최대 크기(MB) |
| `max_sessions_per_user` | `NABIMAN_MAX_SESSIONS_PER_USER` | `100` | 계정당 터미널 세션 수 |
| `sftp_max_connections` | `NABIMAN_SFTP_MAX_CONNECTIONS` | `256` | 동시 SFTP 연결 수 |

### 백업과 감사

| 파일 키 | 환경 변수 | 기본값 | 하는 일 |
|---|---|---|---|
| `default_backup_schedule` | `NABIMAN_DEFAULT_BACKUP_SCHEDULE` | `17 3 * * *`(UTC) | 새 설치의 기본 백업 예약. `off`면 만들지 않음 |
| `default_backup_keep` | `NABIMAN_DEFAULT_BACKUP_KEEP` | `7` | 기본 예약이 남길 백업 수 |
| `audit_ca_file` | `NABIMAN_AUDIT_CA_FILE` | 시스템 인증서 | 감사 기록 외부 전송에 쓸 CA 파일 |
| `audit_forwarding_disabled` | `NABIMAN_AUDIT_FORWARDING_DISABLED` | 꺼짐 | `1`이면 감사 기록 외부 전송을 멈춤 |

### 로그와 모니터링

자세한 내용은 [monitoring.md](monitoring.md) 에 있습니다.

| 파일 키 | 환경 변수 | 기본값 | 하는 일 |
|---|---|---|---|
| `log` | `NABIMAN_LOG` | `info` | 로그 수준. 전체와 대상별로: `warn,http=info`, `debug`, `off` |
| `log_format` | `NABIMAN_LOG_FORMAT` | `text` | `json`이면 한 줄에 JSON 하나 |
| `metrics_token` | `NABIMAN_METRICS_TOKEN` | 없음 | 있으면 `Authorization: Bearer <값>` 으로 `/metrics` 를 읽을 수 있음 (수집기용). 없으면 최고관리자만 |
| `usage_token` | `NABIMAN_USAGE_TOKEN` | 없음 | 있으면 `Authorization: Bearer <값>` 으로 `/api/usage`(사용량·과금 집계)를 읽을 수 있음 (호스팅 컨트롤러용). 없으면 최고관리자만. [hosting-model.md](../commercialization/hosting-model.md) |
| `self_checks` | `NABIMAN_SELF_CHECKS` | `on` | 자체 점검. `off`, 또는 켤 것만: `disk,audit,backup,tmux,timeouts` |
| `self_check_repeat_hours` | `NABIMAN_SELF_CHECK_REPEAT_HOURS` | `6` | 실패가 이어질 때 다시 알리는 간격(시간) |

### 외부 프로그램과 서비스

| 파일 키 | 환경 변수 | 기본값 | 하는 일 |
|---|---|---|---|
| `soffice` | `NABIMAN_SOFFICE` | `PATH`의 `soffice.bin` → `/usr/lib/libreoffice/program/soffice.bin`, `/usr/lib64/…`, `/opt/libreoffice*/program/soffice.bin` → `PATH`의 `soffice` | Office 문서 미리보기(LibreOffice) |
| `rhwp` | `NABIMAN_RHWP` | `PATH`의 `rhwp` → `/usr/local/bin/rhwp`, `/opt/rhwp/bin/rhwp` | 한글(HWP/HWPX) 미리보기 |
| `preview_fonts` | `NABIMAN_PREVIEW_FONTS` | 없음(시스템 글꼴만) | 미리보기에 더할 글꼴 폴더. 안의 `fonts.conf`는 LibreOffice가 씀 |
| `claude` | `NABIMAN_CLAUDE` | `PATH` → `/usr/local/bin`, `/usr/bin`, `/opt/claude/bin` → 각 계정의 `~/.local/bin`, `~/.npm-global/bin`, `~/.claude/local` | Claude 음성 대화가 쓸 `claude`. 화면의 "claude 경로"가 있으면 그것이 우선 |
| `guacd_addr` | `NABIMAN_GUACD_ADDR` | `127.0.0.1:4822` | RDP 콘솔이 쓰는 guacd 주소 |
| `serial_group` | `NABIMAN_SERIAL_GROUP` | 없음(root만) | 브라우저 시리얼 장치를 함께 쓸 그룹 |
| `dictation_url` | `NABIMAN_DICTATION_URL` | 없음(받아쓰기 꺼짐) | 화면에서 받아쓰기 서비스 주소를 저장하지 않았을 때 쓸 주소. 비어 있으면 고객 음성이 어디에도 가지 않습니다 |
| `letsencrypt_email` | `NABIMAN_LETSENCRYPT_EMAIL` | 없음 | 새 인증서 발급에 쓰는 Let's Encrypt 계정 이메일. 없으면 발급을 거절하고 이유를 보여 줌(갱신은 됨) |
| `dns_check_domain` | `NABIMAN_DNS_CHECK_DOMAIN` | 없음(점검 안 함) | DNS 화면 상태 점검이 로컬 DNS에 물어볼 이름 |
| `dns_check_expect` | `NABIMAN_DNS_CHECK_EXPECT` | 없음(아무 주소나 답하면 정상) | 그 이름이 답해야 하는 주소 |
| `dns_db_defaults_file` | `NABIMAN_DNS_DB_DEFAULTS_FILE` | `데이터 디렉터리/nabidns-mysql.cnf` | nabidns DB 접속 정보 파일 |
| — (비밀) | `NABIMAN_DNS_DB_PASSWORD` | 없음 | nabidns DB 비밀번호. 위 파일을 쓰세요 |

### MEC

MEC 연동 설정의 자세한 뜻은 [MEC 운영 문서](../mec-management/07-runbook.md)에 있습니다. 비밀(토큰·비밀번호)은 설정 파일이 아닌 환경 변수로 주세요.

| 파일 키 | 환경 변수 | 기본값 | 하는 일 |
|---|---|---|---|
| `mec_mode` | `NABIMAN_MEC_MODE` | `auto` | `real`, `mock`, `auto` |
| `mec_db` | `NABIMAN_MEC_DB` | `데이터 디렉터리/mec.db` | MEC 데이터베이스 |
| `mec_docs` | `NABIMAN_MEC_DOCS` | `./data/mec_docs` | 만든 인수인계 문서 폴더 |
| `mec_read_only` | `NABIMAN_MEC_READ_ONLY` | 꺼짐 | 켜면 MEC 변경 요청을 막음 |
| `mec_skip_confirm` | `NABIMAN_MEC_SKIP_CONFIRM` | 꺼짐 | 변경 확인 단계를 건너뜀(시험용) |
| `mec_namespace` | `NABIMAN_MEC_NAMESPACE` | `default` | 기본 Kubernetes 네임스페이스 |
| `mec_kubeconfig` | `NABIMAN_MEC_KUBECONFIG` | 없음 | kubeconfig 파일 |
| `mec_lb_pools` | `NABIMAN_MEC_LB_POOLS` | 없음(빈 목록) | MetalLB 주소 풀. 쉼표로 나눈 `이름=시작-끝 [시작-끝…] [auto]`. 예: `tenant=10.0.0.151-10.0.0.200 auto,reserved=10.0.0.231-10.0.0.238` |
| `mec_dcgm_url` | `NABIMAN_MEC_DCGM_URL` | 없음 | GPU 지표(DCGM exporter) 주소 |
| `mec_rancher_url`, `mec_rancher_cluster`, `mec_rancher_insecure` | `NABIMAN_MEC_RANCHER_URL`, `NABIMAN_MEC_RANCHER_CLUSTER`, `NABIMAN_MEC_RANCHER_INSECURE` | 없음, `local`, 꺼짐 | Rancher API |
| — (비밀) | `NABIMAN_MEC_RANCHER_TOKEN` | 없음 | Rancher API 토큰 |
| `mec_harbor_url`, `mec_harbor_user`, `mec_harbor_insecure` | `NABIMAN_MEC_HARBOR_URL`, `NABIMAN_MEC_HARBOR_USER`, `NABIMAN_MEC_HARBOR_INSECURE` | 없음, 없음, 꺼짐 | Harbor 레지스트리 |
| — (비밀) | `NABIMAN_MEC_HARBOR_PASSWORD` | 없음 | Harbor 비밀번호 |
| `mec_axgate_host`, `mec_axgate_port`, `mec_axgate_user`, `mec_axgate_timeout` | `NABIMAN_MEC_AXGATE_HOST`, `NABIMAN_MEC_AXGATE_PORT`, `NABIMAN_MEC_AXGATE_USER`, `NABIMAN_MEC_AXGATE_TIMEOUT` | 없음, `2222`, 없음, `30`(초) | AXGATE 방화벽 CLI |
| — (비밀) | `NABIMAN_MEC_AXGATE_PASSWORD` | 없음 | AXGATE 비밀번호 |
| `mec_axgate_host_key_sha256`, `mec_axgate_legacy_until` | `NABIMAN_MEC_AXGATE_HOST_KEY_SHA256`, `NABIMAN_MEC_AXGATE_LEGACY_UNTIL` | 없음 | AXGATE 호스트 키 고정, 구식 키 허용 기한 |
| `mec_axgate_read_only` | `NABIMAN_MEC_AXGATE_READ_ONLY` | 꺼짐 | 켜면(`1`·`true`·`yes`·`on`) AXGATE를 보기만 합니다. NAT 규칙 추가·삭제·켜기/끄기를 SSH 접속 전에 거절하고(403 `FORBIDDEN_UPSTREAM`, `system: axgate`), SSH 세션에서도 `show …`와 `terminal length 0` 외의 명령은 보내지 않습니다. 관리자 CLI 계정을 연결할 때 켜 두세요 |
| `mec_axgate_vpn`, `mec_axgate_debug`, `mec_axgate_dump_config` | `NABIMAN_MEC_AXGATE_VPN`, `NABIMAN_MEC_AXGATE_DEBUG`, `NABIMAN_MEC_AXGATE_DUMP_CONFIG` | 꺼짐 | VPN 세션 조회, 디버그 출력, 설정 덤프(값이 있으면 켜짐) |

### 서버실 랙

MEC 메뉴의 "서버실 랙" 화면입니다. 두 설정이 모두 없으면 기능이 꺼져 있습니다(메뉴가 보이지 않고, `GET /api/rack/layout`·`GET /api/rack/status`는 "설정 안 됨"으로 답합니다). 장비를 제어하지 않습니다. 쓰는 것은 하나뿐입니다. 관리자가 화면에서 "위치 편집"으로 장비를 옮기고 저장하면 실장도 파일의 새 버전을 만듭니다(아래 "위치 편집과 저장").

| 파일 키 | 환경 변수 | 기본값 | 하는 일 |
|---|---|---|---|
| `rack_layout_file` | `NABIMAN_RACK_LAYOUT_FILE` | 없음 | 랙 실장도 JSON 파일(심볼릭 링크도 됨). 파일이나 링크가 바뀌면 재시작 없이 다시 읽습니다. 읽을 수 없거나 형식이 틀리면 화면에 이유를 보여 줍니다. 한도: 1MiB, 랙 16개, 장비 400대, 랙 높이 1~60U. 장비의 `u`는 맨 위 칸 번호입니다(U1이 맨 아래) |
| `rack_prometheus_url` | `NABIMAN_RACK_PROMETHEUS_URL` | 없음 | 운영 상태를 물어볼 Prometheus 주소(`http(s)://호스트[:포트][/경로]`). 없거나 닿지 않으면 그림은 나오고 상태만 "알 수 없음"으로 보입니다. 질의는 NabiMan 안에 고정되어 있고(파일의 `status_sources`는 쓰지 않음), 결과는 10초 동안 모든 화면이 함께 씁니다 |

**노드가 아닌 장비의 응답 확인.** 실장도 파일에서 `node`도 `node_candidates`도 없고 `ip`(IPv4)가 있는 장비는 응답하는지를 확인해 "정상 응답 / 응답 없음"으로 보여 줍니다. 주소가 없는 장비는 "관리 주소 없음"으로 보이고, 파일에 주소를 적으면 재시작 없이 확인을 시작합니다.

- 먼저 Prometheus가 이미 하고 있는 blackbox 프로브(`probe_success`, `probe_duration_seconds`)를 씁니다. `instance`가 그 주소와 같으면 ICMP 프로브, `주소:포트` 꼴이면 TCP 프로브로 봅니다. 이때는 NabiMan 서버에서 아무것도 보내지 않습니다.
- 프로브가 없는 주소는 NabiMan 서버가 직접 확인합니다: `ping -n -c 1 -W 1 <주소>` 한 번, 또는 장비에 `"check": "tcp:<포트>"`가 있으면 그 포트로 TCP 연결 한 번(1초 제한, 연결되면 바로 닫음). 이 밖에는 아무것도 보내지 않습니다(포트 스캔·SNMP·로그인 없음).
- 장비 하나에 30초에 한 번만 보내고, 그 결과를 열려 있는 모든 화면이 함께 씁니다. 한 번에 16대씩, 한 차례는 6초 안에 끝내며, 직접 확인하는 주소는 128개까지입니다(넘는 장비는 "확인 못 함"으로 보이고 화면에 알립니다).
- 서버에 `ping`이 없거나 보낼 권한이 없으면 그 장비는 "확인 못 함"으로 보이고 이유를 알려 줍니다. `ping`은 보통 `cap_net_raw` 파일 권한이나 `net.ipv4.ping_group_range` 설정으로 root가 아닌 계정에서도 동작합니다. 둘 다 없는 서버에서는 장비에 `"check": "tcp:<포트>"`를 적으면 TCP 연결로 확인합니다.
- `0.x.x.x`, 브로드캐스트(255.255.255.255), 멀티캐스트 주소로는 보내지 않습니다. 사설·공인·루프백·링크로컬 주소는 모두 확인 대상입니다.

실장도 파일에 쓸 수 있는 선택 항목:

| 항목 | 위치 | 값 | 뜻 |
|---|---|---|---|
| `check` | 장비 | `"ping"`(기본) · `"tcp:<포트>"`(1~65535) · `"none"` | 확인 방법. `none`이면 확인하지 않고 "수집 안 함"으로 보입니다. 다른 값이면 파일 전체가 "형식에 맞지 않음"으로 거부되고 어느 장비인지 알려 줍니다 |
| `external` | 랙, 장비 | `true` / `false` | 우리 장비가 아님. 장비에 적은 값이 랙의 값보다 우선하고, 둘 다 없으면 `type`이 `external`인 장비만 외부로 봅니다. 외부 장비가 응답하지 않으면 경고색 없이 회색으로 보이고 "응답 없음" 수에 넣지 않습니다(랙의 `role` 설명 글은 읽지 않습니다) |

"응답 없음"은 Kubernetes 노드의 "중단(NotReady)"과 다른 상태이며, 요약의 주의·중단 수에는 들어가지 않습니다.

#### 위치 편집과 저장

관리자(역할 admin)에게만 "위치 편집" 버튼이 보입니다. 운영자·조회 전용·원격 전용 계정, 범위가 제한된 계정, API 키는 저장할 수 없습니다(`POST /api/rack/layout/moves`는 관리자 전용). 장비를 끌어서(또는 화살표 키로) 옮긴 뒤 "저장"을 누르면 한 번에 저장합니다.

- 있던 파일은 고치지 않습니다. `rack_layout_file`이 있는 폴더에 `rack_layout_YYYYMMDD_vN.json`(한국 시간 날짜, N은 그날 가장 큰 번호 + 1)을 새로 만들고, 이름이 이미 있으면 다음 번호를 씁니다. 임시 파일에 쓰고 디스크에 내린 뒤 이름을 바꾸므로 반쯤 쓰인 파일은 남지 않습니다(권한 0644).
- `rack_layout_file`이 심볼릭 링크면 링크를 새 파일로 바꿉니다(임시 링크를 만들어 이름 바꾸기). 일반 파일이면 새 버전 파일을 같은 폴더에 만든 뒤 그 파일을 같은 내용으로 바꿔 놓습니다(버전 파일은 기록으로 남습니다). 설정이 `rack_layout_YYYYMMDD_vN.json` 꼴의 파일을 직접 가리키면 저장을 거절합니다. 링크나 다른 이름의 파일을 가리키게 해 주세요.
- 내용은 이전 파일 그대로이고 다음만 바뀝니다: 맨 위 `version`(`YYYYMMDD_vN`), 옮긴 장비의 `u`와 `u_confirmed`(true), 다른 랙으로 옮긴 장비는 그 랙의 `devices` 끝으로 이동, 맨 위 `history`에 장비마다 한 줄(`at`·`by`·`id`·`from`·`to`, 최근 500개만 유지). NabiMan이 모르는 항목과 키 순서는 그대로 둡니다. 형식은 UTF-8, 2칸 들여쓰기, 끝에 줄바꿈입니다.
- 저장 전에 확인합니다: 장비와 랙이 있는지, 장비가 랙 안에 들어가는지, 옮긴 뒤 같은 랙의 다른 장비와 겹치지 않는지. 한 번에 64대까지, 계정마다 1분에 30번까지 저장할 수 있습니다.
- 편집을 시작한 뒤 다른 사람(또는 다른 도구)이 새 버전을 올렸으면 저장하지 않고 그 버전을 알려 줍니다(409). 링크를 바꾸지 못하면 새로 만든 파일을 지우고 실패로 답합니다.
- NabiMan을 실행하는 계정이 그 폴더에 쓸 수 있어야 합니다. 쓸 수 없으면 화면에 이유가 나오고 아무것도 바뀌지 않습니다. 저장은 감사 기록에 남습니다(장비 id와 옮기기 전·후 위치).

### 모듈

모듈(MEC 관제, 서버실 랙, VM 콘솔, 문서 미리보기, 받아쓰기·음성, 세션 녹화, 시리얼 브리지, Claude 오케스트레이션, 공개 API, 알림 규칙, 서버 관리)은 최고관리자가 `PUT /api/modules/{id}`로 `off`·`on`·`optional`(사용자 선택) 중 하나로 정합니다. 상태는 데이터 폴더의 `modules.json`에, 사용자별 선택은 `module_prefs.json`에 저장됩니다. 계획과 모듈 목록은 [모듈 세부 계획](../release/modules-plan.md)에 있습니다.

| 파일 키 | 환경 변수 | 기본값 | 하는 일 |
|---|---|---|---|
| `modules_off` | `NABIMAN_MODULES_OFF` | 없음 | 잠가서 끌 모듈 id 목록(`["mec", "rack"]`, 환경 변수는 쉼표로 구분). 여기 적힌 모듈은 꺼져 있고 API로 켤 수 없습니다(409 `MODULE_LOCKED`, 목록에는 `locked: true`). 모듈 id가 아닌 이름이 있으면 서버가 시작하지 않습니다. 모듈 id: `mec` `rack` `console` `preview` `voice` `recording` `serial` `claude` `public-api` `alerts` `host` |

- 꺼진 모듈의 API는 로그인한 누구에게나(최고관리자 포함) 404 `MODULE_DISABLED`로 답하고, 그 모듈의 수집·검사 작업은 다음 주기부터 돌지 않습니다. 진행 중인 연결(열린 콘솔, 진행 중인 녹화)은 끊지 않고 새 연결만 거절합니다. 다시 켜면 재시작 없이 동작합니다. 예외: `mec`는 꺼진 채 시작했으면 연결을 만들지 않으므로, 켠 뒤 재시작해야 합니다(`restart_required: true`).
- `modules.json`이 없거나 어떤 모듈이 파일에 없으면 **켜짐**입니다(업그레이드해도 보이던 것이 그대로 보임). 새로 설치한 서버는 `mec`·`rack`이 꺼진 채 시작합니다.
- `modules.json`이나 `module_prefs.json`을 읽을 수 없으면(JSON이 아님, 모르는 상태 값, 다른 `version`) 서버가 시작하지 않고 어느 파일인지 알려 줍니다. 파일을 고치거나 지우세요(지우면 전부 켜짐).
- 이 기능이 없는 예전 실행 파일로 되돌리면 두 파일을 읽지 않으므로 꺼 둔 모듈이 모두 다시 켜집니다.

### 업데이트

**시스템 → 나비맨 업데이트** 화면과 `nabiman-update`가 쓰는 설정입니다. 동작은 [릴리스·설치·업데이트](../release/README.md#화면에서-업데이트)에 있습니다.

| 파일 키 | 환경 변수 | 기본값 | 하는 일 |
|---|---|---|---|
| `update_check` | `NABIMAN_UPDATE_CHECK` | 켜짐 | 하루에 한 번 새 릴리스가 있는지 확인합니다. `off`(또는 `false`, `0`, `no`)면 스스로 확인하지 않고, 화면의 "지금 확인"만 동작합니다. 확인할 때 보내는 것은 `release-index.json`과 그 서명을 받는 GET 요청 둘뿐이고, 요청에는 제품 이름과 버전(`User-Agent: NabiMan/1.0.1`) 말고는 아무것도 넣지 않습니다 |
| `update_base_url` | `NABIMAN_UPDATE_BASE_URL` | `https://github.com/<update_repo>/releases` | 사내 미러. GitHub 릴리스와 같은 구조여야 합니다: `<주소>/latest/download/release-index.json`(+`.minisig`), `<주소>/download/<버전>/nabiman-linux-<아키텍처>.tar.gz`(+`.minisig`). `https://`만 받습니다(`http://`는 `127.0.0.1`·`localhost`일 때만, 시험용). 서명은 미러를 써도 그대로 확인합니다. `nabiman-update`도 이 값을 `/etc/nabiman/nabiman.env`(또는 `nabiman.toml`)에서 읽습니다 |
| `update_repo` | `NABIMAN_UPDATE_REPO` | `matrixism-cmyk/NabiMan` | 릴리스를 받는 GitHub 저장소(`소유자/이름`) |
| `update_snapshot_keep` | `NABIMAN_UPDATE_SNAPSHOT_KEEP` | `2` | 업데이트 직전에 만드는 데이터 스냅숏을 몇 개 남길지. `0`이면 만들지 않습니다. `nabiman-update`가 `/etc/nabiman/nabiman.env`에서 읽습니다(서버 프로그램은 쓰지 않음) |
| `update_public_key_file` | `NABIMAN_UPDATE_PUBLIC_KEY_FILE` | 없음 | 릴리스 색인의 서명을 확인할 minisign 공개 키 파일. 시험용입니다. 없으면 `/etc/nabiman/release.pub`(install.sh가 설치), 그 파일도 없고 패키지 설치가 아니면 프로그램에 들어 있는 키를 씁니다. 패키지(`nabiman-update`)의 서명 확인에는 영향을 주지 않습니다 |
| `update_install_mode` | `NABIMAN_UPDATE_INSTALL_MODE` | 자동 판별 | 설치 형태를 `packaged`·`managed`·`source`·`dev` 중 하나로 고정합니다. 시험용입니다 |
| `update_state_dir` | `NABIMAN_UPDATE_STATE_DIR` | `/var/lib/nabiman-update`(`update_conf`가 있으면 그 파일의 `STATE_DIR`) | `nabiman-update`가 진행 상태(`state.json`)와 기록(`history.jsonl`)을 쓰는 곳. 서버는 읽기만 합니다. 시험용입니다 |
| `update_conf` | `NABIMAN_UPDATE_CONF` | 없음 | systemd 없는 설치(컨테이너·supervisor)의 배치 파일(`update.conf`)의 절대 경로. `nabiman-managed-setup`이 만들고, 시작 스크립트가 환경 변수로 넘깁니다. 이 파일이 버전 폴더(`LIB_DIR`)·진행 기록(`STATE_DIR`)·서명 키(`CONFIG_DIR/release.pub`)의 위치를 정하고, `nabiman-update --conf`가 같은 파일에서 재시작 명령(`RESTART_CMD`)을 읽습니다. root 또는 나비맨을 실행하는 계정의 파일이어야 하고 다른 계정이 쓸 수 있으면 거부합니다. 지정했는데 읽을 수 없으면 업데이트 설정 오류로 표시합니다. 키와 동작은 [systemd 없이](../release/README.md#systemd-없이컨테이너supervisor) |

자동 업데이트(`update_auto`)와 채널(`update_channel`)은 아직 없습니다. 업데이트는 최고관리자가 화면에서 누르거나 서버에서 `nabiman-update`를 실행할 때만 설치됩니다.

## 새로 설치한 서버에서 달라지는 점

예전 빌드는 이 서버의 값을 기본으로 가졌습니다. 새 빌드를 새 서버에 설치하면:

- **받아쓰기·음성 대답이 꺼져 있습니다.** 음성 서비스 주소와 API 키를 넣기 전에는 마이크 버튼이 나오지 않고, 설정 화면에 "아직 음성 서비스가 설정되지 않았습니다"가 보입니다. 고객 음성이 우리 서비스(`v.bebo.kr`)로 가지 않습니다.
- **새 인증서 발급**(SSL 화면, 가상 호스트 "자동 SSL")은 `NABIMAN_LETSENCRYPT_EMAIL`을 정하기 전까지 거절되고, 이유를 보여 줍니다. 가상 호스트는 만들어지고 인증서만 건너뜁니다.
- **DNS 상태 점검**은 `NABIMAN_DNS_CHECK_DOMAIN`을 정하기 전까지 "점검 안 함"으로 보입니다.
- **MEC LB 주소 풀** 목록이 비어 있습니다.
- **MEC 관제와 서버실 랙 모듈이 꺼져 있습니다.** 연결 설정을 넣은 뒤 최고관리자가 켭니다(위 "모듈"). 업그레이드한 서버는 그대로 켜져 있습니다.
- **개선 리포트 위젯**(오른쪽 아래 "개선 리포트 (외부)")이 나오지 않고, CSP도 외부 frame을 허용하지 않습니다.
- **MEC NOC 경보 띠**에 당직 연락처가 나오지 않습니다.
- LibreOffice, rhwp, Claude Code는 표준 위치와 `PATH`에서 찾습니다. 없으면 그 기능만 꺼지고 진단 화면에 표시됩니다.

## 외부 프로그램 점검

서버는 시작할 때 한 번 선택 프로그램을 확인하고 로그에 한 줄로 남깁니다(`External programs: tmux 3.8, ssh, …; not available: …`). 진단 화면(`네트워크 진단` 아래 "외부 프로그램")과 `GET /api/diagnostics/runtime`의 `tools`에도 같은 결과가 나옵니다. 요청을 처리하는 동안에는 확인하지 않습니다. "다시 확인"은 백그라운드에서 다시 확인하고 잠시 뒤 결과가 바뀝니다.

| 프로그램 | 확인 방법 | 없으면 꺼지는 기능 |
|---|---|---|
| `tmux` | `PATH`, 버전(`tmux -V`) | 터미널 |
| `ssh` | `PATH` | 원격 서버 SSH, 파일(SFTP) |
| `sshpass` | `PATH` | 비밀번호로 로그인하는 서버 |
| `ssh-keygen` | `PATH` | SSH 키 만들기, SSH 인증서 로그인 |
| `socat` | `PATH` | 브라우저 시리얼 장치 |
| `guacd` | `NABIMAN_GUACD_ADDR`에 TCP 연결(1초) | RDP 콘솔 |
| `soffice` | `NABIMAN_SOFFICE` 또는 표준 위치 | Office 문서 미리보기 |
| `rhwp` | `NABIMAN_RHWP` 또는 `PATH` | 한글 문서 미리보기(LibreOffice H2Orestart로 대신할 수 있으면 그것으로) |
| `ffmpeg` | `PATH` | 이 버전에서는 쓰는 기능 없음(표시만) |
| `claude` | `NABIMAN_CLAUDE` 또는 `PATH`·표준 위치 | Claude 음성 대화 |

## 하드코딩 값 목록

2026-11-10 기준 `backend/src`, `frontend/src`, `frontend/public`, `scripts/`에서 `/workspace`, `bebo.kr`, `xos.kr`, `man.bebo`, `v.bebo`, `fix.bebo`, `172.20.`, `115.68.`, `121.147.`, `nabi` 계정, `webmaster@`, 고정 이메일·IP·호스트 이름을 찾은 결과입니다.

### 바꾼 것

| 위치 | 내용 | 새 설정 | 새 기본값 |
|---|---|---|---|
| `backend/src/terminal/office_preview.rs:34` | LibreOffice 경로 `/workspace/opt/libreoffice-26.2.7/…/soffice.bin` | `NABIMAN_SOFFICE` (기존 이름 유지) | `PATH`의 `soffice.bin`/`soffice`, 없으면 `/usr/lib/libreoffice/program/soffice.bin`, `/opt/libreoffice*/program/soffice.bin` |
| `backend/src/terminal/office_preview.rs:36` | rhwp 경로 `/workspace/opt/rhwp-0.8.7/bin/rhwp` | `NABIMAN_RHWP` (기존 이름 유지) | `PATH`의 `rhwp` |
| `backend/src/terminal/office_preview.rs:39` | 한글 글꼴 폴더 `/workspace/opt/fonts-noto-kr` | `NABIMAN_PREVIEW_FONTS` | 없음(시스템 글꼴만) |
| `backend/src/terminal/console_drive.rs:16` | 데이터 디렉터리 두 번째 기본값 `/workspace/var/lib/nabiman` | 없음 — 다른 곳과 같은 데이터 디렉터리(`NABIMAN_DATA_DIR`, 기본 `/var/lib/nabiman`) | `/var/lib/nabiman/guac-drive` |
| `backend/src/terminal/dictation/mod.rs:20` | 받아쓰기 서비스 기본 주소 `https://v.bebo.kr` (고객 음성이 우리 서비스로 감) | `NABIMAN_DICTATION_URL` (저장된 서비스 주소가 없을 때) | 비어 있음 — 받아쓰기 "설정 안 됨" |
| `backend/src/terminal/claude_voice/launch.rs:13` | Claude Code 위치 `/workspace/.npm-global/bin/claude` | `NABIMAN_CLAUDE` (화면의 "claude 경로"가 비어 있을 때) | `PATH`, `/usr/local/bin`, `/usr/bin`, `/opt/claude/bin`, 각 계정의 `~/.local/bin` 등 |
| `backend/src/terminal/claude_voice/mod.rs:20` | 목소리 설명이 한국어로 박혀 있음 | 없음 — 서버는 목소리 id만 보내고 화면이 ko/en/ja로 번역 | — |
| `backend/src/ssl_jobs.rs:83`, `backend/src/vhost.rs:277` | Let's Encrypt 계정 이메일 `webmaster@xos.kr` | `NABIMAN_LETSENCRYPT_EMAIL` | 없음 — 새 인증서 발급은 설정할 때까지 분명한 오류로 거절 (갱신은 그대로 됨) |
| `backend/src/dns.rs:121`, `:128` | DNS 상태 점검이 `xos.kr`가 `115.68.193.237`인지 확인 | `NABIMAN_DNS_CHECK_DOMAIN`, `NABIMAN_DNS_CHECK_EXPECT` | 없음 — 점검 건너뜀("설정 안 됨" 표시) |
| `backend/src/mec/handlers/network.rs:18`, `:28` | MEC LB IP 풀 `172.20.26.151-200`, `172.20.26.231-238` | `NABIMAN_MEC_LB_POOLS` | 없음 — 풀 목록 비어 있음 |
| `backend/src/terminal/rdp_tunnel.rs:15` | guacd 주소 `127.0.0.1:4822` (표준값이지만 고정) | `NABIMAN_GUACD_ADDR` | `127.0.0.1:4822` |
| `backend/src/security_headers.rs:35`, `:154` | CSP `frame-src https://fix.bebo.kr` | `NABIMAN_FEEDBACK_ORIGIN` 에서 만듦 | 위젯 꺼짐 — `frame-src 'self'` |
| `frontend/public/index.html:30` | 모든 화면에서 `/fixhub-admin.js` 로드 | `GET /api/branding` 의 `feedback_widget` 이 있을 때만 화면이 넣음 | 넣지 않음 |
| `frontend/public/fixhub-admin.js:5-6` | 위젯 주소 `https://fix.bebo.kr`, 사이트 id | `NABIMAN_FEEDBACK_ORIGIN`, `NABIMAN_FEEDBACK_SITE` (스크립트 태그의 `data-` 속성으로 전달) | 꺼짐 |
| `frontend/src/components/mec/MecNocPanel.tsx:21` | NOC 담당자 `the@aeokorea.com` | `NABIMAN_NOC_CONTACT` (`/api/branding`) | 없음 — 표시 안 함 |
| `frontend/src/components/terminal/dictation/DictationSettings.tsx:90` | 입력 예시 `https://v.bebo.kr` | 없음 — `https://speech.example.com` | — |
| `frontend/src/i18n/translations/dictation.ts:20`, `claude.ts:30` | 안내문에 `v.bebo.kr` | 없음 — "음성 서비스"로 중립 표현 | — |
| `frontend/src/components/mec/FirewallNatForm.tsx:131`, `:158` | 입력 예시 `121.147.13.246`, `172.20.26.199` | 없음 — 문서용 주소 `203.0.113.10`, `10.0.0.10` | — |
| `frontend/src/components/remote/ClaudeStartDialog.tsx:80` | 입력 예시 `/workspace/project` | 없음 — `/srv/project` | — |
| `backend/src/mec/handlers/settings.rs:129` | systemd 예시의 AXGATE 주소 `121.147.13.228`, `jcia.mec.local` | 없음 — `192.0.2.10`, `mec.example` | — |
| `scripts/deploy-reviewed-runtime.py:12-18` | `/workspace/nabiman`, `/workspace/var/lib/nabiman`, supervisor 설정, playwright chromium, `https://man.bebo.kr` | 명령행 인자 / `NABIMAN_DEPLOY_*` 환경 변수 | 없음 — 필요한 값이 없으면 시작하지 않음 |
| `scripts/smoke-os-accounts.py:89`, `:93` | chromium `/workspace/nabi/.cache/ms-playwright/…` | `NABIMAN_CHROMIUM` | `~/.cache/ms-playwright/chromium-*/chrome-linux64/chrome` 중 하나 |
| `scripts/nabiman-claude:7-9` | 도움말 예시 `/workspace/project` | 없음 — `/srv/project` | — |

### 그대로 둔 것

| 위치 | 내용 | 이유 |
|---|---|---|
| `backend/src/mec/services/axgate_mock.rs`, `kube_mock.rs`, `kube_mock_fixtures.rs` | `121.147.13.x`, `172.20.26.x` | MEC 모의(mock) 모드의 예시 데이터. 실제 모드에서는 쓰지 않음 |
| `backend/src/mec/services/axgate_real/parser.rs`, `preprocess.rs`, `parser_tests.rs` | AXGATE 설정 예문 속 주소 | 파서 설명과 테스트 자료 |
| `backend/src/attack_watch.rs:269-286`, `terminal/topology.rs:226`, `terminal/claude_*_tests.rs`, `terminal/ai_agents.rs:61`, `terminal/claude_peers.rs:317`, `terminal/claude_socket.rs:355-358`, `terminal/serial_bridge.rs:310-314`, `claude_voice/mod.rs:228`, `claude_voice/launch.rs:133` | 테스트 안의 주소·경로·계정 이름(`nabi`, `jcia`) | 테스트 자료일 뿐 동작에 쓰이지 않음 |
| `frontend/src/**/*.test.ts(x)` | `/workspace/…` 경로, `spark.bebo.kr` | 테스트 자료 |
| `backend/src/mec/docgen/text.rs:48`, `docx.rs:61`, `docs/mec-management/**` | `rancher.jcia.mec.local`, `121.147.13.228` | MEC 모듈이 만드는 그 고객사(JCIA) 인수인계 문서와 그 운영 문서. MEC 연동 설정을 문서에 넣는 일은 다음 단계 |
| `backend/src/terminal/claude_socket.rs:11`, `claude_remote.rs:55`, `claude_peers_procs.rs:104`, `serial_bridge.rs:192` | 주석 속 예시 | 설명. 동작과 무관 |
| `frontend/src/components/terminal/dictation/uplink.ts:6`, `:25` | 주석에 음성 서비스 문서 위치 | 설명(문구만 중립으로 바꿈) |
| `nabi` 계정 | 코드에서 특정 계정을 가정하는 곳 없음 | 이 서버의 `NABIMAN_SERIAL_GROUP=nabi`는 시작 스크립트(저장소 밖)에서 설정 |
