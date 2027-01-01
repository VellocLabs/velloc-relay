// Every text the scripts show, in each language of the page, and the addresses
// of the downloads. English is the source. A text that holds a name is a
// function that takes the element for it and returns the pieces in order.

/** The channel whose installers the page offers: 'beta' or 'stable'. */
const CHANNEL = 'beta';

const UBUNTU_BETA = 'https://github.com/VellocLabs/velloc-chromium/releases/download/ubuntu-latest/velloc-beta_amd64.deb';
const INSTALLERS = {
  beta: { windows: 'https://velloc.app/client-download/VellocSetup-beta.exe', ubuntu: UBUNTU_BETA },
  // Ubuntu has no stable package.
  stable: { windows: 'https://velloc.app/client-download/VellocSetup.exe', ubuntu: UBUNTU_BETA },
};

/** The installer for each system that has one. Each address always gives the newest version. */
export const installers = INSTALLERS[CHANNEL];
/** Every version, for every system. */
export const DOWNLOADS_URL = 'https://velloc.app/download/';

const en = {
  pageTitle: 'Velloc Code invite',

  inviteTitle: (sharer) => [sharer, ' is sharing AI models with you'],
  whatItIs: (sharer) => ['Use ', sharer, "'s models in Velloc Code, without an API key of your own."],

  models: 'Models',
  modelCount: (count) => (count === 1 ? '1 model' : `${count} models`),
  moreModels: (count) => ` and ${count} more`,
  allowance: 'Daily allowance',
  budget: 'Budget',
  allowanceValue: (amount) => `About ${amount}`,
  acceptBy: 'Accept by',
  acceptByValue: (date) => date,
  asks: (sharer) => [sharer, ' will see'],
  askSystem: 'your operating system',
  askDevice: 'a code for your computer',
  askCountry: 'your country',
  askIp: 'your IP address',
  separator: ', ',
  unchecked: 'Details come from the invite, the name from the sender. Accept only from people you know.',

  haveVelloc: 'Already have Velloc Code?',
  haveHint: 'Look at the invite and accept it in the app.',
  open: 'Open in Velloc Code',
  openHint: 'Your browser asks for permission first. Nothing is added until you accept in Velloc Code.',
  opened: 'Asked your browser to open Velloc Code. Look for its question near the top of this window.',

  newToVelloc: 'New to Velloc Code?',
  newHint: 'An AI coding agent for your computer.',
  downloadWindows: 'Download for Windows',
  downloadUbuntu: 'Download for Ubuntu',
  stepInstall: 'Install and start Velloc Code.',
  stepStart: 'This invite appears by itself.',
  downloadedAndCopied: 'Download started. The invite was also copied, so Velloc Code can find it when it first starts.',
  downloadedNotCopied:
    'Download started, but the invite could not be copied. When Velloc Code is installed, come back here and choose Open in Velloc Code.',
  downloads: 'Other versions and systems',
  downloadsLabel: 'Other versions and systems (opens in a new tab)',
  noMac: 'Velloc Code is not available for Mac yet',
  noSystem: 'Velloc Code is not available for this system',
  supported: 'It runs on Windows and Ubuntu. Open this link on a computer that has one of them.',

  nothingHappened: "Invite didn't appear in Velloc Code?",
  helpOpen: 'If you just installed Velloc Code, come back here and choose Open in Velloc Code.',
  helpBrowser:
    'Open the link from the message in a regular browser such as Edge or Chrome. Browsers built into chat apps often cannot start Velloc Code.',
  helpUpdate: 'Update Velloc Code if it is old, then try again.',
  helpCopy: 'Or copy the invite, then close Velloc Code and start it again. It finds the invite when it starts.',
  copy: 'Copy invite',
  copied: 'Invite copied.',
  copyFailed: 'The invite could not be copied. Copy the link from the message instead.',

  privacy:
    'This page reads the invite in your browser and sends it nowhere. Velloc Code checks whether it is still available when you accept.',

  phoneTitle: 'Velloc Code runs on a computer',
  phone: 'Open this link on the computer where you want to use it. You can copy it and send it to yourself.',

  expiredTitle: (sharer) => ['This invite from ', sharer, ' is out of date'],
  expired: (sharer, date) => [`It had to be accepted by ${date}. Ask `, sharer, ' for a new one.'],
  incompleteTitle: 'This link is not a complete invite',
  incomplete: 'Part of it is missing. Ask the person who sent it to copy the whole link and send it again.',
  newerVersionTitle: 'This invite was made by a newer Velloc Code',
  newerVersion: 'Update Velloc Code to use it.',

  aboutTitle: 'About Velloc Code',
  about: 'Velloc Code is an AI coding agent that runs on your computer.',
  get: 'Get Velloc Code',
  getLabel: 'Get Velloc Code (opens in a new tab)',
};

const zh = {
  pageTitle: 'Velloc Code 邀请',

  inviteTitle: (sharer) => [sharer, ' 把 AI 模型共享给你用'],
  whatItIs: (sharer) => ['在 Velloc Code 里直接使用 ', sharer, ' 的模型，不需要自己的 API 密钥。'],

  models: '模型',
  modelCount: (count) => `${count} 个模型`,
  moreModels: (count) => `，另有 ${count} 个`,
  allowance: '每日用量',
  budget: '预算',
  allowanceValue: (amount) => `约 ${amount}`,
  acceptBy: '接受期限',
  acceptByValue: (date) => `${date}前`,
  asks: (sharer) => [sharer, ' 会看到'],
  askSystem: '你的操作系统',
  askDevice: '你电脑的设备编号',
  askCountry: '你所在的国家',
  askIp: '你的 IP 地址',
  separator: '、',
  unchecked: '以上信息来自邀请，名字由发送者自己填写。请只接受你认识的人发来的邀请。',

  haveVelloc: '已经安装了 Velloc Code？',
  haveHint: '在应用里查看并接受这个邀请。',
  open: '在 Velloc Code 中打开',
  openHint: '浏览器会先问你一次。在 Velloc Code 里点“接受”之前，不会添加任何东西。',
  opened: '已经请浏览器打开 Velloc Code。请留意窗口上方浏览器的询问。',

  newToVelloc: '还没有 Velloc Code？',
  newHint: '运行在你电脑上的 AI 编程助手。',
  downloadWindows: '下载 Windows 版',
  downloadUbuntu: '下载 Ubuntu 版',
  stepInstall: '安装并启动 Velloc Code。',
  stepStart: '这个邀请会自动出现。',
  downloadedAndCopied: '已开始下载。邀请也已复制，Velloc Code 第一次启动时能找到它。',
  downloadedNotCopied: '已开始下载，但没能复制邀请。装好 Velloc Code 后，请回到这里点“在 Velloc Code 中打开”。',
  downloads: '其他版本和系统',
  downloadsLabel: '其他版本和系统（在新标签页中打开）',
  noMac: 'Velloc Code 暂时没有 Mac 版',
  noSystem: 'Velloc Code 不支持这个系统',
  supported: '它可以在 Windows 和 Ubuntu 上运行。请在装有这两种系统之一的电脑上打开这条链接。',

  nothingHappened: '邀请没有在 Velloc Code 里出现？',
  helpOpen: '如果刚装好 Velloc Code，请回到这里点“在 Velloc Code 中打开”。',
  helpBrowser: '请用 Edge 或 Chrome 这样的普通浏览器打开消息里的链接。聊天软件自带的浏览器常常无法启动 Velloc Code。',
  helpUpdate: '如果 Velloc Code 版本较旧，请先更新再试。',
  helpCopy: '或者复制邀请，然后关闭并重新启动 Velloc Code，它启动时会找到这个邀请。',
  copy: '复制邀请',
  copied: '邀请已复制。',
  copyFailed: '没能复制邀请。请改为复制消息里的链接。',

  privacy:
    '本页只在你的浏览器里读取邀请，不会把它发送到任何地方。邀请是否还有效，由 Velloc Code 在你接受时检查。',

  phoneTitle: 'Velloc Code 在电脑上运行',
  phone: '请在你想使用它的电脑上打开这条链接。可以先复制，再发给自己。',

  expiredTitle: (sharer) => [sharer, ' 的这个邀请已经过期'],
  expired: (sharer, date) => [`它需要在 ${date}前接受。请向 `, sharer, ' 要一个新的。'],
  incompleteTitle: '这条链接不是完整的邀请',
  incomplete: '链接缺了一部分。请让发送的人复制完整的链接再发一次。',
  newerVersionTitle: '这个邀请来自更新版本的 Velloc Code',
  newerVersion: '请更新 Velloc Code 后再使用。',

  aboutTitle: '关于 Velloc Code',
  about: 'Velloc Code 是运行在你电脑上的 AI 编程助手。',
  get: '获取 Velloc Code',
  getLabel: '获取 Velloc Code（在新标签页中打开）',
};

export const catalogs = { en, zh };

// The first of the reader's languages that the page has; English without one.
// It is also the locale of dates and amounts, so they fit the text around them.
const locale = navigator.languages.find((tag) => /^(en|zh)\b/i.test(tag) && isLocale(tag)) ?? 'en-US';
const chinese = /^zh/i.test(locale);

/** Whether a tag is well formed; the formatters throw on any other. */
function isLocale(tag) {
  try {
    return Intl.getCanonicalLocales(tag).length > 0;
  } catch {
    return false;
  }
}

/** The language of the texts, for the `lang` attribute. */
export const language = chinese ? 'zh-CN' : 'en';
export const strings = chinese ? zh : en;

const dollars = new Intl.NumberFormat(locale, {
  style: 'currency',
  currency: 'USD',
  currencyDisplay: 'narrowSymbol',
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});
const day = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric' });

/** @param {number} amount hundredths of a US cent */
export const formatAmount = (amount) => dollars.format(amount / 10_000);
/** @param {number} seconds Unix seconds */
export const formatDay = (seconds) => day.format(new Date(seconds * 1000));
