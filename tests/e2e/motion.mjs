export async function motionCoverage({page, origin, browserName, artifacts}) {
  const viewport = page.viewportSize();
  try {
    const {landingDesignCoverage} = await import('./landing-design.mjs');
    await landingDesignCoverage({page,origin,browserName,artifacts});
  } finally {
    await page.emulateMedia({reducedMotion:'no-preference'});
    if (viewport) await page.setViewportSize(viewport);
  }
}
