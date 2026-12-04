# API 경로별 접근 권한

> 이 문서는 `backend/src/route_access/` 의 표에서 만들어집니다. 직접 고치지 말고 표를 고친 뒤
> `NABIMAN_WRITE_ROUTE_DOC=1 cargo test route_access` 로 다시 만드세요.
> 표와 이 문서가 다르거나, 표에 없는 경로가 등록되어 있으면 테스트가 실패합니다.

NabiMan 의 API 는 허용 목록 방식입니다. 등록된 모든 경로가 아래 표에 등급과 함께 올라 있고,
표에 없는 경로는 최고관리자 말고는 아무도 부를 수 없습니다. 새 기능을 만들면 표에 올리기 전까지
운영자·조회자·원격 회원에게 닫혀 있습니다.

- **최고관리자**(활성 admin)는 이 표로 판단하지 않습니다. 다만 `/api/backup`, `/api/audit`, `/api/apikeys`
  는 admin 전용이고, `/api/diagnostics/support-report` 는 admin 의 POST 만 됩니다.
- **범위가 정해진 계정**(소속·tenant 로 제한된 운영자·조회자, 새로 만든 계정 모두)은 `scope_access` 의
  별도 허용 목록을 따릅니다. 아래 운영자·조회자 열은 범위 제한이 없는 (이전부터 있던) 계정의 권한입니다.
- **API 키**(`nbm_…`)는 키에 준 범위의 GET 만 됩니다 (`api_keys`).
- 처리기 안에서 한 번 더 확인하는 곳(소유자, 2단계 인증, 최고관리자 확인 등)은 이 표보다 좁을 수 있습니다.

## 등급

| 등급 | 운영자(operator) | 조회자(viewer) |
|---|---|---|
| 공개 | 로그인 없이 (처리기가 비밀번호·공유 비밀을 확인) | 같음 |
| 관리자 전용 | — | — |
| 조회 | GET | GET |
| 운영 | 모든 메서드 | GET |
| 계정 | 모든 메서드 (자기 로그인·비밀번호·2단계 인증) | 모든 메서드 |

원격 회원(remote) 열: `—` 는 닫힘, 메서드 목록은 그 메서드만, "본인 것만" 은 처리기가 회원 본인의
세션·콘솔인지 확인, "서버 규칙" 은 `member_servers` 가 경로의 서버가 회원 본인 것이거나 배정된
것인지(쓰기는 허용된 경우만) 확인합니다. 관리자가 끈 기능(받아쓰기, 서버 등록, 서버 간 복사)은
목록에 있어도 막힙니다.

## 요약

- 등록된 API 경로: 358개
- 공개 35 · 관리자 전용 107 · 조회 53 · 운영 156 · 계정 7
- 원격 회원이 닿는 경로: 66개 (메서드 지정 27 · 본인 것만 18 · 서버 규칙 21)

## 검토가 필요해 보이는 권한 (바꾸지 않고 그대로 옮김)

범위 제한이 없는 운영자 계정 기준입니다. 새로 만드는 운영자는 범위 제한 계정이라 해당하지 않습니다.

- `POST /api/updates/upgrade`, `/api/updates/upgrade-package`: 운영자가 시스템 전체 업그레이드를 할 수 있습니다.
  처리기에 별도 확인이 없고, 반면 `/api/packages/install`·`remove` 는 운영자에게 막혀 있어 서로 맞지 않습니다.
- `POST /api/mec/v1/users/{id}/reset-password`, tenant 생성·가져오기·삭제, 노드 cordon·taint 등 MEC 쓰기:
  운영자에게 열려 있고, 일부 처리기는 확인 헤더 말고는 역할을 보지 않습니다.
- `/api/firewall/add`·`delete`, `/api/ipblock/ban`·`unban`, `/api/services/action`, `/api/sessions/kill`,
  `/api/ssl/issue`·`renew`, `/api/license/activate`, `/api/notifications/*`(외부 발송 채널), `/api/alerts/rules*`:
  운영자가 바꿀 수 있습니다. 운영 업무로 의도한 것인지 확인이 필요합니다.
- 조회자도 읽을 수 있는 것: `/api/logs`(시스템 저널), `/api/cron`(root crontab), `/api/users`(전체 계정 목록),
  `/api/notifications/channels`, `/api/database/backups`.

## 경로 표

모듈 열: 그 경로가 속한 모듈(`backend/src/modules/registry.rs`). 모듈이 꺼져 있으면 누구에게나
404 `MODULE_DISABLED` 로 답합니다(로그인하지 않은 호출은 그 전에 401). `코어` 는 끌 수 없습니다.

| 경로 | 모듈 | 등급 | 운영자 | 조회자 | 원격 회원 | 비고 |
|---|---|---|---|---|---|---|
| `/api/accounts` | `host` | 조회 | GET | GET | — |  |
| `/api/accounts/options` | `host` | 조회 | GET | GET | — |  |
| `/api/accounts/password` | `host` | 조회 | GET | GET | — |  |
| `/api/alerts/rules` | `alerts` | 운영 | 모든 메서드 | GET | — |  |
| `/api/alerts/rules/{id}` | `alerts` | 운영 | 모든 메서드 | GET | — |  |
| `/api/apikeys` | `public-api` | 관리자 전용 | — | — | — |  |
| `/api/apikeys/{id}` | `public-api` | 관리자 전용 | — | — | — |  |
| `/api/app-settings` | 코어 | 운영 | 모든 메서드 | GET | GET |  |
| `/api/audit` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/audit/clear` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/audit/export` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/audit/forwarding` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/audit/forwarding/{id}/test` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/audit/forwarding/{id}/{action}` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/audit/health` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/audit/verify` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/auth/2fa/disable` | 코어 | 계정 | 모든 메서드 | 모든 메서드 | POST |  |
| `/api/auth/2fa/recovery-codes` | 코어 | 운영 | 모든 메서드 | GET | — | POST 는 모든 계정 |
| `/api/auth/2fa/setup` | 코어 | 계정 | 모든 메서드 | 모든 메서드 | POST |  |
| `/api/auth/2fa/status` | 코어 | 운영 | 모든 메서드 | GET | — | GET 는 모든 계정 |
| `/api/auth/2fa/verify` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/auth/2fa/verify-setup` | 코어 | 계정 | 모든 메서드 | 모든 메서드 | POST |  |
| `/api/auth/activity` | 코어 | 계정 | 모든 메서드 | 모든 메서드 | POST |  |
| `/api/auth/change-password` | 코어 | 계정 | 모든 메서드 | 모든 메서드 | POST |  |
| `/api/auth/ldap/config` | 코어 | 조회 | GET | GET | — |  |
| `/api/auth/ldap/login` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/auth/ldap/provider` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/auth/ldap/test` | 코어 | 조회 | GET | GET | — |  |
| `/api/auth/login` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/auth/logout` | 코어 | 계정 | 모든 메서드 | 모든 메서드 | POST |  |
| `/api/auth/oauth/authorize` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/auth/oauth/callback` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/auth/oauth/config` | 코어 | 조회 | GET | GET | — |  |
| `/api/auth/oauth/provider` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/auth/passkeys` | 코어 | 운영 | 모든 메서드 | GET | — | GET 는 모든 계정 |
| `/api/auth/passkeys/delete` | 코어 | 운영 | 모든 메서드 | GET | — | POST 는 모든 계정 |
| `/api/auth/passkeys/login/begin` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/auth/passkeys/login/finish` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/auth/passkeys/register/begin` | 코어 | 운영 | 모든 메서드 | GET | — | POST 는 모든 계정 |
| `/api/auth/passkeys/register/finish` | 코어 | 운영 | 모든 메서드 | GET | — | POST 는 모든 계정 |
| `/api/auth/passkeys/rename` | 코어 | 운영 | 모든 메서드 | GET | — | POST 는 모든 계정 |
| `/api/auth/refresh` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/auth/register` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/auth/sessions` | 코어 | 조회 | GET | GET | — | GET 는 모든 계정 |
| `/api/auth/sessions/revoke` | 코어 | 조회 | GET | GET | — | POST 는 모든 계정 |
| `/api/auth/sessions/revoke-all` | 코어 | 조회 | GET | GET | — | POST 는 모든 계정 |
| `/api/auth/sessions/revoke-others` | 코어 | 조회 | GET | GET | — | POST 는 모든 계정 |
| `/api/backup` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/backup/create` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/backup/create-compressed` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/backup/create-encrypted` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/backup/delete` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/backup/restore` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/backup/restore-encrypted` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/backup/schedules` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/backup/schedules/{id}` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/backup/schedules/{id}/run` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/branding` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/config/services` | `host` | 조회 | GET | GET | — |  |
| `/api/config/{service_id}` | `host` | 관리자 전용 | — | — | — |  |
| `/api/config/{service_id}/diff` | `host` | 관리자 전용 | — | — | — |  |
| `/api/config/{service_id}/restart` | `host` | 관리자 전용 | — | — | — |  |
| `/api/config/{service_id}/rollback` | `host` | 관리자 전용 | — | — | — |  |
| `/api/config/{service_id}/validate` | `host` | 관리자 전용 | — | — | — |  |
| `/api/config/{service_id}/versions` | `host` | 관리자 전용 | — | — | — |  |
| `/api/containers` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/containers/available` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/containers/images` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/containers/images/remove` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/containers/logs` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/containers/remove` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/containers/restart` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/containers/start` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/containers/stop` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/cron` | `host` | 조회 | GET | GET | — |  |
| `/api/cron/add` | `host` | 조회 | GET | GET | — |  |
| `/api/cron/delete` | `host` | 조회 | GET | GET | — |  |
| `/api/cron/snapshot` | `host` | 조회 | GET | GET | — |  |
| `/api/cron/update` | `host` | 조회 | GET | GET | — |  |
| `/api/cshare/{token}` | `console` | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/cshare/{token}/dictation` | `voice` + `console` | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/cshare/{token}/ws` | `console` | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/database/available` | `host` | 조회 | GET | GET | — |  |
| `/api/database/backup` | `host` | 조회 | GET | GET | — |  |
| `/api/database/backups` | `host` | 조회 | GET | GET | — |  |
| `/api/database/query` | `host` | 조회 | GET | GET | — |  |
| `/api/database/restore` | `host` | 조회 | GET | GET | — |  |
| `/api/database/status` | `host` | 조회 | GET | GET | — |  |
| `/api/diagnostics/nslookup` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/diagnostics/ping` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/diagnostics/port-check` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/diagnostics/runtime` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/diagnostics/support-report` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/diagnostics/traceroute` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/disks/status` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/dns/available` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/dns/status` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/files/browse` | `host` | 관리자 전용 | — | — | — |  |
| `/api/files/chmod` | `host` | 관리자 전용 | — | — | — |  |
| `/api/files/delete` | `host` | 관리자 전용 | — | — | — |  |
| `/api/files/download` | `host` | 관리자 전용 | — | — | — |  |
| `/api/files/mkdir` | `host` | 관리자 전용 | — | — | — |  |
| `/api/files/read` | `host` | 관리자 전용 | — | — | — |  |
| `/api/files/upload` | `host` | 관리자 전용 | — | — | — |  |
| `/api/files/write` | `host` | 관리자 전용 | — | — | — |  |
| `/api/firewall/add` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/firewall/delete` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/firewall/status` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/ipblock/ban` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/ipblock/banned` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/ipblock/log` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/ipblock/status` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/ipblock/unban` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/license` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/license/activate` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/license/features` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/logs` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/logs/units` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mail/available` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mail/status` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/audit/logs` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/audit/logs/{id}` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/dashboard/activity` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/dashboard/live` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/dashboard/live/stream` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/dashboard/summary` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/docs/downloads/{id}` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/docs/generate` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/docs/generated` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/docs/templates` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/firewall/nat-rules` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/firewall/nat-rules/{id}` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/firewall/public-ips` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/firewall/security-policies` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/firewall/sync` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/gpu/allocations` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/gpu/overview` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/gpu/usage` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/health/summary` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/jobs` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/jobs/{id}` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/jobs/{id}/recovery` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/jobs/{id}/stream` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/network/ingresses` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/network/ingresses/{namespace}/{name}` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/network/lb-pools` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/network/services` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/nodes` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/nodes/{name}` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/nodes/{name}/cordon` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/nodes/{name}/gpu-mode` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/nodes/{name}/labels` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/nodes/{name}/pods` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/nodes/{name}/taints` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/nodes/{name}/uncordon` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/settings/snapshot` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/storage/harbor/projects` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/storage/harbor/projects/{project}/images` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/storage/overview` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/storage/pvcs` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/discover` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/access-delegation` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/delegated-access-context` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/delete-preflight` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/guide.docx` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/guide.txt` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/import` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/managed-memberships` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/managed-memberships/{operation_id}/revoke` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/members` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/members/{binding_id}` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/members/{user_id}/access-plan` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/membership-operations` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/membership-operations/{operation_id}/associate` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/membership-operations/{operation_id}/reconcile` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/pending-managed-grants` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/quota-usage` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/resources` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/scoped-managed-memberships` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/tenants/{id}/starter-kit` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/users` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/users/{id}` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/mec/v1/users/{id}/reset-password` | `mec` | 운영 | 모든 메서드 | GET | — |  |
| `/api/modules` | 코어 | 조회 | GET | GET | GET |  |
| `/api/modules/mine` | 코어 | 계정 | 모든 메서드 | 모든 메서드 | PUT |  |
| `/api/modules/{id}` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/network/status` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/notifications/channels` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/notifications/channels/{id}` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/notifications/history` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/notifications/templates` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/notifications/templates/{id}` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/notifications/test` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/openapi.json` | `public-api` | 운영 | 모든 메서드 | GET | — |  |
| `/api/orchestration/guide` | `claude` | 운영 | 모든 메서드 | GET | — |  |
| `/api/packages/install` | `host` | 조회 | GET | GET | — |  |
| `/api/packages/installed` | `host` | 조회 | GET | GET | — |  |
| `/api/packages/remove` | `host` | 조회 | GET | GET | — |  |
| `/api/packages/search` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/preview/office` | `preview` | 운영 | 모든 메서드 | GET | — |  |
| `/api/processes` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/processes/inspect/{pid}` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/processes/kill` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/processes/options` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/rack/layout` | `rack` | 운영 | 모든 메서드 | GET | — |  |
| `/api/rack/layout/moves` | `rack` | 관리자 전용 | — | — | — |  |
| `/api/rack/status` | `rack` | 운영 | 모든 메서드 | GET | — |  |
| `/api/remote-servers` | 코어 | 조회 | GET | GET | GET, POST |  |
| `/api/remote-servers/check-all` | 코어 | 조회 | GET | GET | — |  |
| `/api/remote-servers/facts` | 코어 | 조회 | GET | GET | — |  |
| `/api/remote-servers/ssh-ca` | 코어 | 조회 | GET | GET | — |  |
| `/api/remote-servers/ssh-key` | 코어 | 조회 | GET | GET | — |  |
| `/api/remote-servers/ssh-key/generate` | 코어 | 조회 | GET | GET | — |  |
| `/api/remote-servers/{id}` | 코어 | 조회 | GET | GET | 서버 규칙 (본인·배정 서버) |  |
| `/api/remote-servers/{id}/attacks` | 코어 | 조회 | GET | GET | — |  |
| `/api/remote-servers/{id}/check` | 코어 | 조회 | GET | GET | 서버 규칙 (본인·배정 서버) |  |
| `/api/remote-servers/{id}/deploy-key` | 코어 | 조회 | GET | GET | — |  |
| `/api/remote-servers/{id}/detect` | 코어 | 조회 | GET | GET | 서버 규칙 (본인·배정 서버) |  |
| `/api/remote-servers/{id}/exec` | 코어 | 조회 | GET | GET | — |  |
| `/api/remote-servers/{id}/host-key` | 코어 | 조회 | GET | GET | 서버 규칙 (본인·배정 서버) |  |
| `/api/remote-servers/{id}/host-trust` | 코어 | 조회 | GET | GET | 서버 규칙 (본인·배정 서버) |  |
| `/api/remote-servers/{id}/test-key` | 코어 | 조회 | GET | GET | — |  |
| `/api/remote/console` | `console` | 운영 | 모든 메서드 | GET | GET |  |
| `/api/remote/console-creds` | `console` | 운영 | 모든 메서드 | GET | — |  |
| `/api/remote/consoles` | `console` | 운영 | 모든 메서드 | GET | GET, POST |  |
| `/api/remote/consoles/{id}` | `console` | 운영 | 모든 메서드 | GET | 본인 것만 (처리기에서 확인) |  |
| `/api/remote/consoles/{key}/access` | `console` | 운영 | 모든 메서드 | GET | 본인 것만 (처리기에서 확인) |  |
| `/api/remote/consoles/{key}/shares` | `console` | 운영 | 모든 메서드 | GET | 본인 것만 (처리기에서 확인) |  |
| `/api/remote/consoles/{key}/shares/{token}` | `console` | 운영 | 모든 메서드 | GET | 본인 것만 (처리기에서 확인) |  |
| `/api/remote/consoles/{target}/drive` | `console` | 운영 | 모든 메서드 | GET | 본인 것만 (처리기에서 확인) |  |
| `/api/remote/consoles/{target}/drive/{name}` | `console` | 운영 | 모든 메서드 | GET | 본인 것만 (처리기에서 확인) |  |
| `/api/remote/rdp` | `console` | 운영 | 모든 메서드 | GET | — |  |
| `/api/remote/serial` | `serial` | 운영 | 모든 메서드 | GET | — |  |
| `/api/scope-settings/{kind}/{id}` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/scope-settings/{kind}/{id}/history` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/server/history` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/server/status` | 코어 | 운영 | 모든 메서드 | GET | — |  |
| `/api/services` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/services/action` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/services/operations/{id}` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/sessions` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/sessions/kill` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/sessions/last` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/share/{token}` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/auth` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/dictation` | `voice` | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/attrs` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/checksum` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/delete` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/download` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/download-folder` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/link` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/list` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/mkdir` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/rename` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/stream` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/upload` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/upload-abort` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/upload-finish` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/upload-part` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/files/usage` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/share/{token}/ws` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/api/ssl/certificates` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/ssl/issue` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/ssl/renew` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/ssl/renew/{domain}` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/swap/status` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/system/update` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/system/update/apply` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/system/update/check` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/system/update/history` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/system/update/rollback` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/terminal` | 코어 | 관리자 전용 | — | — | GET |  |
| `/api/terminal/claude-events` | `claude` | 관리자 전용 | — | — | — |  |
| `/api/terminal/claude-lead` | `claude` | 관리자 전용 | — | — | — |  |
| `/api/terminal/claude-remote` | `claude` | 관리자 전용 | — | — | — |  |
| `/api/terminal/claude/chats` | `voice` | 관리자 전용 | — | — | — |  |
| `/api/terminal/claude/chats/{id}` | `voice` | 관리자 전용 | — | — | — |  |
| `/api/terminal/claude/chats/{id}/ask` | `voice` | 관리자 전용 | — | — | — |  |
| `/api/terminal/claude/chats/{id}/stop` | `voice` | 관리자 전용 | — | — | — |  |
| `/api/terminal/claude/settings` | `voice` | 관리자 전용 | — | — | — |  |
| `/api/terminal/claude/speak` | `voice` | 관리자 전용 | — | — | — |  |
| `/api/terminal/claude/test` | `voice` | 관리자 전용 | — | — | — |  |
| `/api/terminal/copies` | 코어 | 관리자 전용 | — | — | GET, POST |  |
| `/api/terminal/copies/{job}/cancel` | 코어 | 관리자 전용 | — | — | POST |  |
| `/api/terminal/dictation` | `voice` | 관리자 전용 | — | — | GET |  |
| `/api/terminal/dictation/settings` | `voice` | 관리자 전용 | — | — | GET |  |
| `/api/terminal/dictation/speak` | `voice` | 관리자 전용 | — | — | POST |  |
| `/api/terminal/dictation/test` | `voice` | 관리자 전용 | — | — | — |  |
| `/api/terminal/dictation/voiceprint` | `voice` | 관리자 전용 | — | — | GET |  |
| `/api/terminal/files/{id}/share-link` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/paste-file` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/terminal/recording/settings` | `recording` | 관리자 전용 | — | — | — |  |
| `/api/terminal/recordings` | `recording` | 관리자 전용 | — | — | — |  |
| `/api/terminal/recordings/{sid}` | `recording` | 관리자 전용 | — | — | — |  |
| `/api/terminal/serial` | `serial` | 관리자 전용 | — | — | — |  |
| `/api/terminal/session-order` | 코어 | 관리자 전용 | — | — | GET, PUT |  |
| `/api/terminal/sessions` | 코어 | 관리자 전용 | — | — | GET |  |
| `/api/terminal/sessions/{id}` | 코어 | 관리자 전용 | — | — | 본인 것만 (처리기에서 확인) |  |
| `/api/terminal/sessions/{id}/claude` | `claude` | 관리자 전용 | — | — | 본인 것만 (처리기에서 확인) |  |
| `/api/terminal/sessions/{id}/close` | `claude` | 관리자 전용 | — | — | 본인 것만 (처리기에서 확인) |  |
| `/api/terminal/sessions/{id}/cwd` | 코어 | 관리자 전용 | — | — | 본인 것만 (처리기에서 확인) |  |
| `/api/terminal/sessions/{id}/keepalive` | 코어 | 관리자 전용 | — | — | 본인 것만 (처리기에서 확인) |  |
| `/api/terminal/sessions/{id}/name` | 코어 | 관리자 전용 | — | — | 본인 것만 (처리기에서 확인) |  |
| `/api/terminal/sessions/{id}/scrollback` | 코어 | 관리자 전용 | — | — | 본인 것만 (처리기에서 확인) |  |
| `/api/terminal/sessions/{id}/serial` | `serial` | 관리자 전용 | — | — | 본인 것만 (처리기에서 확인) |  |
| `/api/terminal/sessions/{id}/settings` | 코어 | 관리자 전용 | — | — | 본인 것만 (처리기에서 확인) |  |
| `/api/terminal/sessions/{id}/share` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/terminal/sessions/{id}/share-link` | 코어 | 관리자 전용 | — | — | 본인 것만 (처리기에서 확인) |  |
| `/api/terminal/sessions/{id}/status` | `claude` | 관리자 전용 | — | — | 본인 것만 (처리기에서 확인) |  |
| `/api/terminal/sessions/{id}/timeout` | 코어 | 관리자 전용 | — | — | 본인 것만 (처리기에서 확인) |  |
| `/api/terminal/settings` | 코어 | 관리자 전용 | — | — | GET, PUT |  |
| `/api/terminal/sftp/columns` | 코어 | 관리자 전용 | — | — | GET, PUT |  |
| `/api/terminal/sftp/{id}/attrs` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/sftp/{id}/checksum` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/sftp/{id}/delete` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/sftp/{id}/download` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/sftp/{id}/download-folder` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/sftp/{id}/link` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/sftp/{id}/list` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/sftp/{id}/mkdir` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/sftp/{id}/rename` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/sftp/{id}/stream` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/sftp/{id}/upload` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/sftp/{id}/upload-abort` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/sftp/{id}/upload-finish` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/sftp/{id}/upload-part` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/sftp/{id}/usage` | 코어 | 관리자 전용 | — | — | 서버 규칙 (본인·배정 서버) |  |
| `/api/terminal/share-links` | 코어 | 관리자 전용 | — | — | GET |  |
| `/api/terminal/share-links/{token}` | 코어 | 관리자 전용 | — | — | DELETE |  |
| `/api/terminal/start-options` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/terminal/tickets` | 코어 | 관리자 전용 | — | — | POST |  |
| `/api/terminal/topology` | `claude` | 관리자 전용 | — | — | — |  |
| `/api/traffic/current` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/traffic/summary` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/updates/check` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/updates/upgrade` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/updates/upgrade-package` | `host` | 운영 | 모든 메서드 | GET | — |  |
| `/api/usage` | 코어 | 관리자 전용 | — | — | — |  |
| `/api/users` | 코어 | 조회 | GET | GET | — |  |
| `/api/users/me` | 코어 | 조회 | GET | GET | GET |  |
| `/api/users/memberships` | 코어 | 조회 | GET | GET | — |  |
| `/api/users/my-address` | 코어 | 조회 | GET | GET | — |  |
| `/api/users/{id}` | 코어 | 조회 | GET | GET | — |  |
| `/api/users/{id}/external-identities/rancher` | 코어 | 조회 | GET | GET | — |  |
| `/api/users/{id}/overview` | 코어 | 조회 | GET | GET | — |  |
| `/api/users/{id}/review` | 코어 | 조회 | GET | GET | — |  |
| `/api/users/{id}/share-links/revoke` | 코어 | 조회 | GET | GET | — |  |
| `/api/users/{id}/sign-out` | 코어 | 조회 | GET | GET | — |  |
| `/api/vhost` | `host` | 조회 | GET | GET | — |  |
| `/api/vhost/config` | `host` | 관리자 전용 | — | — | — |  |
| `/api/vhost/config/{domain}` | `host` | 관리자 전용 | — | — | — |  |
| `/api/vhost/delete` | `host` | 조회 | GET | GET | — |  |
| `/healthz` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
| `/metrics` | 코어 | 관리자 전용 | — | — | — |  |
| `/readyz` | 코어 | 공개 | (로그인 없이) | (로그인 없이) | — |  |
