/**
 * Genuine DOM layout, overflow, visibility, overlap, and tap-target verification.
 */

export async function auditViewportLayout(
  page,
  { viewportName = 'viewport', width, height, requiredLocators = [], modalActive = false } = {},
) {
  if (width && height) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(100);
  }

  const metrics = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    docScrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body ? document.body.scrollWidth : 0,
  }));

  if (metrics.docScrollWidth > metrics.innerWidth || metrics.bodyScrollWidth > metrics.innerWidth) {
    throw new Error(
      `[${viewportName}] Horizontal overflow detected: innerWidth=${metrics.innerWidth}, docScrollWidth=${metrics.docScrollWidth}, bodyScrollWidth=${metrics.bodyScrollWidth}`,
    );
  }

  const checkedControls = [];
  for (const item of requiredLocators) {
    const { name, locator } = item;
    await locator.waitFor({ state: 'visible', timeout: 5000 });
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    if (!box || box.width <= 0 || box.height <= 0) {
      throw new Error(`[${viewportName}] Required control "${name}" has non-positive bounding box: ${JSON.stringify(box)}`);
    }
    const right = box.x + box.width;
    const bottom = box.y + box.height;
    if (box.x < -0.5 || right > metrics.innerWidth + 0.5) {
      throw new Error(
        `[${viewportName}] Required control "${name}" is horizontally clipped: left=${box.x}, right=${right}, innerWidth=${metrics.innerWidth}`,
      );
    }
    if (box.y < -0.5 || bottom > metrics.innerHeight + 0.5) {
      throw new Error(
        `[${viewportName}] Required control "${name}" is vertically outside viewport after scrollIntoView: top=${box.y}, bottom=${bottom}, innerHeight=${metrics.innerHeight}`,
      );
    }
    checkedControls.push({ name, x: box.x, y: box.y, width: box.width, height: box.height });
  }

  const domAudit = await page.evaluate((isModalActive) => {
    function isElementVisible(el) {
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const style = window.getComputedStyle(cur);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
          return false;
        }
        cur = cur.parentElement;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }

    function describeEl(el) {
      const tag = el.tagName.toLowerCase();
      const label =
        el.getAttribute('aria-label') ||
        el.getAttribute('placeholder') ||
        (el.textContent || '').trim().slice(0, 40);
      return `${tag}${label ? `("${label}")` : ''}`;
    }

    let root = document.body;
    if (isModalActive) {
      const dialogs = Array.from(document.querySelectorAll('[role="alertdialog"], [role="dialog"]')).filter(
        isElementVisible,
      );
      if (dialogs.length > 0) {
        root = dialogs[dialogs.length - 1];
      } else {
        const fallbackModals = Array.from(document.querySelectorAll('div, section, aside')).filter((el) => {
          if (!isElementVisible(el)) return false;
          const text = (el.textContent || '').toLowerCase();
          const buttons = el.querySelectorAll('button');
          return (
            buttons.length >= 2 &&
            (text.includes('are you sure') || text.includes('confirm') || text.includes('delete'))
          );
        });
        if (fallbackModals.length > 0) {
          root = fallbackModals[fallbackModals.length - 1];
        }
      }
    }

    const candidates = Array.from(
      root.querySelectorAll('button, input, textarea, select, a[href], [role="button"]'),
    ).filter((el) => {
      if (el.tagName === 'INPUT' && el.getAttribute('type') === 'hidden') return false;
      return isElementVisible(el);
    });

    const items = candidates.map((el) => {
      const rect = el.getBoundingClientRect();
      return {
        el,
        desc: describeEl(el),
        tag: el.tagName,
        type: (el.getAttribute('type') || '').toLowerCase(),
        role: (el.getAttribute('role') || '').toLowerCase(),
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    });

    const overlaps = [];
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i];
        const b = items[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) {
          continue;
        }
        const interW = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const interH = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (interW > 0.5 && interH > 0.5) {
          overlaps.push({
            a: a.desc,
            b: b.desc,
            interW: Math.round(interW * 100) / 100,
            interH: Math.round(interH * 100) / 100,
          });
        }
      }
    }

    const isMobile = window.innerWidth < 768;
    const minBtnW = 32;
    const minBtnH = isMobile ? 36 : 32;
    const tapFailures = [];
    const tapWarnings = [];

    for (const item of items) {
      const isButtonLike =
        item.tag === 'BUTTON' ||
        item.role === 'button' ||
        (item.tag === 'INPUT' && (item.type === 'submit' || item.type === 'button'));

      if (isButtonLike) {
        if (item.width < minBtnW || item.height < minBtnH) {
          tapFailures.push({
            control: item.desc,
            width: Math.round(item.width * 100) / 100,
            height: Math.round(item.height * 100) / 100,
            minRequired: `${minBtnW}x${minBtnH}`,
          });
        } else if (isMobile && (item.width < 44 || item.height < 44)) {
          tapWarnings.push({
            control: item.desc,
            width: Math.round(item.width * 100) / 100,
            height: Math.round(item.height * 100) / 100,
          });
        }
      } else if (
        (item.tag === 'INPUT' || item.tag === 'TEXTAREA' || item.tag === 'SELECT') &&
        item.type !== 'checkbox' &&
        item.type !== 'radio'
      ) {
        if (item.width < 48 || item.height < 32) {
          tapFailures.push({
            control: item.desc,
            width: Math.round(item.width * 100) / 100,
            height: Math.round(item.height * 100) / 100,
            minRequired: '48x32',
          });
        }
      }
    }

    return {
      interactiveCount: items.length,
      overlaps,
      tapFailures,
      tapWarnings,
    };
  }, modalActive);

  if (domAudit.overlaps.length > 0) {
    throw new Error(
      `[${viewportName}] Overlapping interactive controls detected: ${JSON.stringify(domAudit.overlaps)}`,
    );
  }

  if (domAudit.tapFailures.length > 0) {
    throw new Error(
      `[${viewportName}] Unusable/cramped interactive control dimensions: ${JSON.stringify(domAudit.tapFailures)}`,
    );
  }

  return {
    viewportName,
    innerWidth: metrics.innerWidth,
    innerHeight: metrics.innerHeight,
    scrollWidth: Math.max(metrics.docScrollWidth, metrics.bodyScrollWidth),
    checkedControlsCount: checkedControls.length,
    interactiveCount: domAudit.interactiveCount,
    tapTargetWarnings: domAudit.tapWarnings,
  };
}
