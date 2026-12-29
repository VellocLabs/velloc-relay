// What the browser says about the device it runs on.

/**
 * Whether this device counts as a phone (docs/invite-link.md section 4). A
 * tablet that presents itself as a Mac is recognised by its touch points, and
 * so is one that presents itself as a Linux computer, by its processor too.
 */
export function isPhone() {
  return (
    navigator.userAgentData?.mobile === true ||
    /Android|iPhone|iPad|iPod|Mobile/.test(navigator.userAgent) ||
    (/^Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1) ||
    (/^Linux (arm|aarch)/.test(navigator.platform) && navigator.maxTouchPoints > 0)
  );
}

/**
 * The system of a computer. Every Linux counts as Ubuntu, whose name is on
 * the download.
 *
 * @returns {'windows' | 'ubuntu' | 'mac' | 'other'}
 */
export function computerSystem() {
  const agent = navigator.userAgent;
  if (/Windows/.test(agent)) return 'windows';
  if (/Macintosh/.test(agent)) return 'mac';
  return /Linux/.test(agent) ? 'ubuntu' : 'other';
}
