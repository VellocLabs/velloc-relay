/**
 * Whether this device counts as a phone (docs/invite-link.md section 4). A
 * tablet that presents itself as a Mac is recognised by its touch points.
 */
export function isPhone() {
  return (
    navigator.userAgentData?.mobile === true ||
    /Android|iPhone|iPad|iPod|Mobile/.test(navigator.userAgent) ||
    (/^Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1)
  );
}
