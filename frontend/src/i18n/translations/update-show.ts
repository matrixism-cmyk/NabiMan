import type { Translations } from '../../shared/i18n';

// 나비맨 업데이트: the staged view shown while an update or a rollback runs, and its end.
const t: Translations = {
  'update.show.title.update': { ko: '나비맨 업데이트 설치', en: 'Installing the NabiMan update', ja: 'NabiMan 更新のインストール' },
  'update.show.title.rollback': { ko: '이전 버전으로 되돌리기', en: 'Rolling back to the previous version', ja: '前のバージョンに戻す' },
  'update.show.now.requested': { ko: '업데이트 프로그램을 시작하고 있습니다.', en: 'Starting the updater.', ja: '更新プログラムを起動しています。' },
  'update.show.now.download': { ko: '릴리스 패키지를 받고 있습니다.', en: 'Downloading the release package.', ja: 'リリースパッケージをダウンロードしています。' },
  'update.show.now.verify': { ko: '받은 패키지의 서명을 확인하고 있습니다.', en: 'Checking the signature of the package.', ja: 'パッケージの署名を確認しています。' },
  'update.show.now.backup': { ko: '바꾸기 전에 지금 데이터를 스냅숏으로 남기고 있습니다.', en: 'Taking a snapshot of the data before anything changes.', ja: '変更の前に、現在のデータのスナップショットを作成しています。' },
  'update.show.now.switch': { ko: '새 버전으로 교체하고 있습니다.', en: 'Switching to the new version.', ja: '新しいバージョンに切り替えています。' },
  'update.show.now.rollback.switch': { ko: '이전 버전으로 교체하고 있습니다.', en: 'Switching back to the previous version.', ja: '前のバージョンに切り替えています。' },
  'update.show.now.restart': { ko: '나비맨이 다시 시작하고 있습니다. 곧 자동으로 다시 연결됩니다.', en: 'NabiMan is restarting. This page reconnects by itself.', ja: 'NabiMan が再起動しています。まもなく自動的に再接続します。' },
  'update.show.now.health': { ko: '새 버전이 정상으로 동작하는지 확인하고 있습니다.', en: 'Checking that the new version works.', ja: '新しいバージョンが正常に動作するか確認しています。' },
  'update.show.now.rollback.health': { ko: '이전 버전이 정상으로 동작하는지 확인하고 있습니다.', en: 'Checking that the previous version works.', ja: '前のバージョンが正常に動作するか確認しています。' },
  'update.show.done.update': { ko: '{version} 설치 완료', en: '{version} installed', ja: '{version} のインストール完了' },
  'update.show.done.rollback': { ko: '{version} 버전으로 되돌렸습니다', en: 'Rolled back to {version}', ja: '{version} に戻しました' },
  'update.show.total': { ko: '걸린 시간 {time}', en: 'Took {time}', ja: '所要時間 {time}' },
  'update.show.confirmHint': { ko: '확인을 누르면 화면을 새로 고칩니다.', en: 'OK reloads this page.', ja: 'OK を押すとページを再読み込みします。' },
  'update.show.rolledBack': { ko: '새 버전이 정상으로 올라오지 않아 이전 버전으로 되돌렸습니다', en: 'The new version did not come up healthy, so the server went back', ja: '新しいバージョンが正常に起動しなかったため、前のバージョンに戻しました' },
  'update.show.previousRunning': { ko: '지금은 이전 버전({version})으로 동작하고 있습니다.', en: 'The previous version ({version}) is running now.', ja: '現在は前のバージョン（{version}）で動作しています。' },
  'update.show.failed.update': { ko: '업데이트를 끝내지 못했습니다', en: 'The update did not finish', ja: '更新を完了できませんでした' },
  'update.show.failed.rollback': { ko: '되돌리기를 끝내지 못했습니다', en: 'The rollback did not finish', ja: '元に戻す処理を完了できませんでした' },
  'update.show.stoppedAt': { ko: '{stage} 단계에서 멈췄습니다.', en: 'It stopped at: {stage}.', ja: '{stage} の段階で停止しました。' },
  'update.show.unchanged': { ko: '설치된 버전은 {version} 그대로입니다.', en: 'The installed version is still {version}.', ja: 'インストール済みバージョンは {version} のままです。' },
  'update.show.snapshot': { ko: '업데이트 직전의 데이터 스냅숏:', en: 'Data snapshot taken just before the update:', ja: '更新直前のデータスナップショット:' },
  'update.show.stopped': { ko: '멈춤', en: 'stopped', ja: '停止' },
  'update.show.background': { ko: '배경에서 계속', en: 'Continue in the background', ja: 'バックグラウンドで続ける' },
  'update.show.under1s': { ko: '1초 미만', en: 'under 1 s', ja: '1秒未満' },
  'update.show.seconds': { ko: '{n}초', en: '{n} s', ja: '{n}秒' },
  'update.show.minutes': { ko: '{m}분 {s}초', en: '{m} min {s} s', ja: '{m}分{s}秒' },
};

export default t;
