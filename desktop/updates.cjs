const { EventEmitter } = require('node:events');

function canInstallUpdates(config, platform) {
  return config.signedUpdates === true || (platform === 'win32' && config.updatesEnabled === true);
}

function availableVersion(release, currentVersion) {
  if (!release || release.draft || release.prerelease || !/^v\d+\.\d+\.\d+$/.test(release.tag_name) || !/^\d+\.\d+\.\d+$/.test(currentVersion)) throw new Error('Invalid release version.');
  const next = release.tag_name.slice(1).split('.').map(Number), current = currentVersion.split('.').map(Number);
  const difference = next.map((value, index) => value - current[index]).find(value => value !== 0) || 0;
  return difference > 0 ? release.tag_name.slice(1) : null;
}

function editionDownload(release, edition, platform, arch) {
  availableVersion(release, '0.0.0');
  const version = release.tag_name.slice(1);
  const filename = `${edition.artifactPrefix}-${version}-${platform === 'win32' ? 'win' : 'mac'}-${arch}-unsigned.${platform === 'win32' ? 'exe' : 'dmg'}`;
  const url = `https://github.com/colewinstead/VeriCivil/releases/download/${release.tag_name}/${filename}`;
  return release.assets?.some(asset => asset.name === filename && asset.browser_download_url === url) ? { version, url } : null;
}

function isEditionUpdate(info, edition, platform, arch) {
  if (!/^\d+\.\d+\.\d+$/.test(info?.version)) return false;
  const filename = `${edition.artifactPrefix}-${info.version}-${platform === 'win32' ? 'win' : 'mac'}-${arch}-unsigned.exe`;
  return Array.isArray(info.files) && info.files.length > 0 && info.files.every(file => file.url === filename);
}

function closeForUpdate(window) {
  if (!window || window.isDestroyed()) return Promise.resolve(true);
  return new Promise((resolve, reject) => {
    const contents = window.webContents;
    const cleanup = () => { window.removeListener('closed', closed); contents.removeListener('will-prevent-unload', prevented); };
    const closed = () => { cleanup(); resolve(true); };
    const prevented = event => { if (!event.defaultPrevented) { cleanup(); resolve(false); } };
    window.once('closed', closed);
    contents.once('will-prevent-unload', prevented);
    try { window.close(); } catch (error) { cleanup(); reject(error); }
  });
}

class Updates extends EventEmitter {
  constructor(updater, { enabled, version, isDirty, blocker = () => "", closeWindows, record, discover, validateUpdate = () => true, downloadHint = 'Get the latest download at vericivil.com/downloads.' }) {
    super();
    this.updater = updater;
    this.isDirty = isDirty;
    this.blocker = blocker;
    this.closeWindows = closeWindows;
    this.record = record;
    this.enabled = enabled;
    this.discover = discover;
    this.downloadHint = downloadHint;
    this.state = { status: enabled ? 'idle' : 'disabled', version, message: enabled ? 'Updates are checked automatically. Download and restart require your approval.' : `This Mac or portable build requires manual updates. ${downloadHint}` };
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.disableWebInstaller = true;
    updater.logger = null;
    for (const [event, status] of [['checking-for-update', 'checking'], ['update-available', 'available'], ['update-not-available', 'current'], ['update-downloaded', 'downloaded']]) {
      updater.on(event, info => {
        if (['available', 'downloaded'].includes(status) && !validateUpdate(info)) {
          record('update_failed', 'ERR_UPDATE_EDITION');
          this.publish({ status: 'error', message: 'The update does not match this desktop edition. Your current app is unchanged.' });
          return;
        }
        this.publish({ status, nextVersion: info?.version || '', message: '', notes: typeof info?.releaseNotes === 'string' ? info.releaseNotes.slice(0, 12000) : '' });
      });
    }
    updater.on('download-progress', progress => this.publish({ status: 'downloading', percent: Math.max(0, Math.min(100, Number(progress.percent) || 0)) }));
    updater.on('error', error => { record('update_failed', error.code); this.publish({ status: 'error', message: 'The update could not finish. Your current app is unchanged. Check your connection and retry.' }); });
  }
  publish(update) { this.state = { ...this.state, ...update }; this.emit('state', this.state); }
  async action(action) {
    if (!['check', 'download', 'install'].includes(action)) throw new Error('Unknown update action.');
    if (!this.enabled) {
      if (action === 'check' && this.discover && this.state.status !== 'checking') {
        this.publish({ status: 'checking', message: 'Checking for a newer desktop download…' });
        try {
          const nextVersion = await this.discover();
          this.publish({ status: nextVersion ? 'manual' : 'disabled', nextVersion: nextVersion || '', message: nextVersion ? `Version ${nextVersion} is available. This Mac or portable build requires a manual download.` : 'No newer desktop release was found. This Mac or portable build requires manual updates.' });
        } catch { this.publish({ status: 'disabled', message: `Could not check for updates. You can keep working offline. ${this.downloadHint}` }); }
      }
      return this.state;
    }
    try {
      if (action === 'check' && !['checking', 'downloading', 'downloaded', 'installing'].includes(this.state.status)) await this.updater.checkForUpdates();
      if (action === 'download' && this.state.status === 'available') {
        this.publish({ status: 'downloading', percent: 0 });
        await this.updater.downloadUpdate();
      }
      if (action === 'install' && this.state.status === 'downloaded') {
        const blocker = this.blocker();
        if (blocker || this.isDirty()) {
          this.publish({ message: blocker || 'Save your project before restarting to install the update.' });
          return this.state;
        }
        // Close through the normal unsaved-work guard before invoking the updater.
        if (!await this.closeWindows()) return this.state;
        this.publish({ status: 'installing', message: 'Restarting to install…' });
        this.updater.quitAndInstall(true, true);
      }
    } catch (error) {
      this.record('update_failed', error.code);
      this.publish({ status: 'error', message: 'The update could not finish. Your current app is unchanged. Check your connection and retry.' });
    }
    return this.state;
  }
}
module.exports = { Updates, availableVersion, editionDownload, isEditionUpdate, closeForUpdate, canInstallUpdates };
