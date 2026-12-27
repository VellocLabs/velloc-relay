// The only place that navigates to a `velloc://` link.

/**
 * Asks the browser to open an invite in Velloc. A browser that refuses by
 * throwing is ignored: the page cannot tell whether Velloc is installed.
 *
 * @param {string} code the part of the invite after `vshare1.`
 */
export function openInVelloc(code) {
  try {
    location.assign(`velloc://share/#vshare1.${code}`);
  } catch {
    // The page already shows what to do when nothing happens.
  }
}
