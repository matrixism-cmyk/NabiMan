import { Lang } from './index';

/** What MEC pages say when an outside system is not connected, failed, or may only be read. */
const mecNotice: Record<string, Record<Lang, string>> = {
  'mec.notice.notConnected': {
    ko: '{system} 연결이 설정되지 않았습니다.',
    en: '{system} is not connected.',
    ja: '{system}の接続が設定されていません。',
  },
  'mec.notice.needs': {
    ko: '이 화면은 {system} 연결이 있어야 볼 수 있습니다.',
    en: 'This page needs a {system} connection.',
    ja: 'この画面は{system}に接続すると表示されます。',
  },
  'mec.notice.partEmpty': {
    ko: '{system}에서 가져오는 항목은 비어 있습니다.',
    en: 'What comes from {system} is left empty.',
    ja: '{system}から取得する項目は空になっています。',
  },
  'mec.notice.dashboardAxgate': {
    ko: 'AXGATE 연결이 없어 NAT·공인 IP 항목은 비어 있습니다.',
    en: 'Without AXGATE the NAT and public IP figures are left empty.',
    ja: 'AXGATEに接続していないため、NAT・グローバルIPの項目は空になっています。',
  },
  'mec.notice.storageHarbor': {
    ko: 'Harbor 연결이 없어 프로젝트 목록은 비어 있습니다.',
    en: 'Without Harbor the project list is left empty.',
    ja: 'Harborに接続していないため、プロジェクト一覧は空になっています。',
  },
  'mec.notice.metrics': {
    ko: 'CPU·메모리 사용률은 비어 있습니다.',
    en: 'CPU and memory use are left empty.',
    ja: 'CPU・メモリ使用率は空になっています。',
  },
  'mec.notice.openSettings': {
    ko: 'MEC 설정에서 연결하기',
    en: 'Connect it in MEC settings',
    ja: 'MEC設定で接続する',
  },
  'mec.notice.askAdmin': {
    ko: '연결은 관리자가 MEC 설정에서 할 수 있습니다.',
    en: 'An administrator can connect it in MEC settings.',
    ja: '接続は管理者がMEC設定で行えます。',
  },
  'mec.notice.failed': {
    ko: '정보를 불러오지 못했습니다.',
    en: 'Could not load this.',
    ja: '情報を読み込めませんでした。',
  },
  'mec.notice.retry': { ko: '다시 시도', en: 'Try again', ja: '再試行' },
  'mec.notice.details': { ko: '자세히', en: 'Details', ja: '詳細' },
  'mec.notice.cardOff': { ko: '연결 안 됨', en: 'Not connected', ja: '未接続' },
  'mec.notice.cardOffHelper': {
    ko: '{system} 연결 필요',
    en: 'Needs {system}',
    ja: '{system}の接続が必要',
  },
  'mec.dash.publicIpOff': {
    ko: '공인 IP는 AXGATE 연결 필요',
    en: 'Public IPs need AXGATE',
    ja: 'グローバルIPはAXGATEの接続が必要',
  },
  'mec.storage.subtitleNoHarbor': {
    ko: 'LB {used}/{total} · PVC {pvcs}개 (Bound {bound}) · Harbor 연결 안 됨',
    en: 'LB {used}/{total} · PVC {pvcs} (Bound {bound}) · Harbor not connected',
    ja: 'LB {used}/{total} · PVC {pvcs}件 (Bound {bound}) · Harbor 未接続',
  },
  'mec.health.notSetUp': { ko: '설정 안 됨', en: 'not set up', ja: '未設定' },
  'mec.notice.createNeeds': {
    ko: '{system} 연결이 없어 사용할 수 없습니다.',
    en: 'Not available without a {system} connection.',
    ja: '{system}に接続していないため使用できません。',
  },
  'mec.err.notConfigured': {
    ko: '{system} 연결이 설정되지 않았습니다.',
    en: '{system} is not connected.',
    ja: '{system}の接続が設定されていません。',
  },
  'mec.err.unreachable': {
    ko: '{system}에 연결하지 못했습니다.',
    en: 'Could not reach {system}.',
    ja: '{system}に接続できませんでした。',
  },
  'mec.err.forbidden': {
    ko: '{system}에서 이 요청을 허용하지 않았습니다.',
    en: '{system} did not allow this request.',
    ja: '{system}がこのリクエストを許可しませんでした。',
  },
  'mec.err.readOnlyCluster': {
    ko: '이 나비맨은 클러스터를 읽기 전용으로 연결해 변경할 수 없습니다.',
    en: 'This NabiMan is connected to the cluster read-only, so it cannot make changes.',
    ja: 'このNabiManはクラスターに読み取り専用で接続しているため、変更できません。',
  },
  'mec.err.readOnlyMode': {
    ko: 'MEC 읽기 전용 모드로 실행 중이라 변경할 수 없습니다.',
    en: 'MEC is running in read-only mode, so changes are not allowed.',
    ja: 'MECが読み取り専用モードで動作しているため、変更できません。',
  },
  'mec.readOnly.badge': { ko: '읽기 전용 연결', en: 'Read-only connection', ja: '読み取り専用接続' },
  'mec.readOnly.whyAxgate': {
    ko: 'AXGATE를 읽기 전용으로 연결해 방화벽 설정을 변경할 수 없습니다.',
    en: 'AXGATE is connected read-only, so the firewall cannot be changed from here.',
    ja: 'AXGATEに読み取り専用で接続しているため、ファイアウォールの設定は変更できません。',
  },
  'mec.readOnly.why': {
    ko: '이 나비맨은 클러스터를 읽기 전용으로 연결해 변경할 수 없습니다.',
    en: 'This NabiMan is connected to the cluster read-only, so it cannot make changes.',
    ja: 'このNabiManはクラスターに読み取り専用で接続しているため、変更できません。',
  },
};

export default mecNotice;
