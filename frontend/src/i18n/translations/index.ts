import { sharedStrings } from '../../shared/i18n';
import type { Lang, Translations } from '../../shared/i18n';
import common from './common';
import cron from './cron';
import processes from './processes';
import monitoring from './monitoring';
import management from './management';
import security from './security';
import passkey from './passkey';
import mec from './mec';
import mecLive from './mec-live';
import mecDashboard from './mec-dashboard';
import mecTenants from './mec-tenants';
import mecNodes from './mec-nodes';
import mecGpuStorage from './mec-gpu-storage';
import mecFirewall from './mec-firewall';
import mecOps from './mec-ops';
import mecWizard from './mec-wizard';
import mecNotice from './mec-notice';
import noc from './noc';
import rack from './rack';
import rackEdit from './rack-edit';
import terminal from './terminal';
import share from './share';
import dictation from './dictation';
import sessionSettings from './session-settings';
import sftp from './sftp';
import remoteProtocols from './remote-protocols';
import remoteBase from './remote-base';
import remoteConsoleKeep from './remote-console-keep';
import consoleWindows from './console-windows';
import claude from './claude';
import claudeVoices from './claude-voices';
import diagnosticsTools from './diagnostics-tools';
import claudePeer from './claude-peer';
import aiGuide from './ai-guide';
import graph from './graph';
import users from './users';
import usersDetail from './users-detail';
import usersAccess from './users-access';
import usersGrants from './users-grants';
import usersScope from './users-scope';
import scope from './scope';
import signup from './signup';
import sftpSniff from './sftp-sniff';
import terminalFile from './terminal-file';
import about from './about';
import firstRun from './first-run';
import auditChange from './audit-change';
import license from './license';
import update from './update';
import updateShow from './update-show';
import modules from './modules';

export type { Lang };
export { LANG_LABELS } from '../../shared/i18n';

const translations: Translations = {
  ...sharedStrings,
  ...common,
  ...license,
  ...update,
  ...updateShow,
  ...modules,
  ...cron,
  ...processes,
  ...monitoring,
  ...management,
  ...security,
  ...passkey,
  ...auditChange,
  ...mec,
  ...mecLive,
  ...mecDashboard,
  ...mecTenants,
  ...mecNodes,
  ...mecGpuStorage,
  ...mecFirewall,
  ...mecOps,
  ...mecWizard,
  ...mecNotice,
  ...noc,
  ...rack,
  ...rackEdit,
  ...terminal,
  ...share,
  ...dictation,
  ...sessionSettings,
  ...remoteBase,
  ...remoteConsoleKeep,
  ...consoleWindows,
  ...sftp,
  ...claude,
  ...claudeVoices,
  ...diagnosticsTools,
  ...claudePeer,
  ...aiGuide,
  ...graph,
  ...remoteProtocols,
  ...users,
  ...usersDetail,
  ...usersAccess,
  ...usersGrants,
  ...usersScope,
  ...scope,
  ...signup,
  ...sftpSniff,
  ...terminalFile,
  ...about,
  ...firstRun,
};

export default translations;
