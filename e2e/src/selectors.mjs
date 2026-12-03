/**
 * Opaque-box semantic selectors for the Notes Manager UI.
 * Uses only ARIA roles, labels, placeholders, visible text, and structural semantics.
 * Zero coupling to internal Vue component names or CSS class names.
 */

export async function getCreateFormControls(page) {
  const forms = page.locator('form');
  const count = await forms.count();

  let fallbackWithTextarea = null;

  for (let i = 0; i < count; i += 1) {
    const form = forms.nth(i);
    if (!(await form.isVisible().catch(() => false))) {
      continue;
    }

    const insideDialog = await form
      .evaluate((el) => Boolean(el.closest('[role="dialog"], [role="alertdialog"]')))
      .catch(() => false);
    if (insideDialog) {
      continue;
    }

    const hasTextarea = (await form.locator('textarea').count()) > 0;
    if (!hasTextarea) {
      continue;
    }

    if (!fallbackWithTextarea) {
      fallbackWithTextarea = form;
    }

    const hasCreateAction =
      (await form.getByRole('button', { name: /create|add|new/i }).count()) > 0;
    const hasCancelAction =
      (await form.getByRole('button', { name: /^cancel$/i }).count()) > 0;

    if (hasCreateAction || !hasCancelAction) {
      return buildCreateControls(form);
    }
  }

  if (fallbackWithTextarea) {
    return buildCreateControls(fallbackWithTextarea);
  }

  const mainScope = page.locator('main, [role="main"], body').first();
  return buildCreateControls(mainScope);
}

function buildCreateControls(scope) {
  const titleInput = scope
    .getByLabel(/title/i)
    .or(scope.getByPlaceholder(/title/i))
    .or(scope.locator('input[type="text"], input:not([type])').first())
    .first();

  const contentInput = scope
    .getByLabel(/content|body|note|description/i)
    .or(scope.getByPlaceholder(/content|body|write|note|description/i))
    .or(scope.locator('textarea').first())
    .first();

  const submitButton = scope
    .getByRole('button', { name: /create|add|save|submit/i })
    .first();

  return {
    scope,
    titleInput,
    contentInput,
    submitButton,
  };
}

export function getSearchInput(page) {
  return page
    .getByRole('searchbox')
    .or(page.getByLabel(/search|filter/i))
    .or(page.getByPlaceholder(/search|filter/i))
    .or(page.locator('input[type="search"]'))
    .first();
}

export async function findNoteCard(page, noteTitle, options = {}) {
  const { timeout = 5000 } = options;
  const deadline = Date.now() + timeout;

  while (Date.now() <= deadline) {
    const deleteBtn = page.getByRole('button', { name: /delete|remove/i });
    const editBtn = page.getByRole('button', { name: /edit|update|modify/i });

    const semanticWithBoth = page
      .locator('article, li, [role="listitem"]')
      .filter({ hasText: noteTitle })
      .filter({ has: deleteBtn })
      .filter({ has: editBtn });

    if ((await semanticWithBoth.count()) > 0) {
      const candidate = semanticWithBoth.last();
      if (await candidate.isVisible().catch(() => false)) {
        return candidate;
      }
    }

    const semanticWithDelete = page
      .locator('article, li, [role="listitem"]')
      .filter({ hasText: noteTitle })
      .filter({ has: deleteBtn });

    if ((await semanticWithDelete.count()) > 0) {
      const candidate = semanticWithDelete.last();
      if (await candidate.isVisible().catch(() => false)) {
        return candidate;
      }
    }

    const genericCard = page
      .locator('section, div')
      .filter({ hasText: noteTitle })
      .filter({ has: deleteBtn })
      .filter({ has: editBtn });

    if ((await genericCard.count()) > 0) {
      const candidate = genericCard.last();
      if (await candidate.isVisible().catch(() => false)) {
        return candidate;
      }
    }

    await page.waitForTimeout(100);
  }

  throw new Error(`Could not find visible note card containing title: "${noteTitle}"`);
}

export async function isNoteCardVisible(page, noteTitle) {
  const deleteBtn = page.getByRole('button', { name: /delete|remove/i });
  const matching = page
    .locator('article, li, [role="listitem"], section, div')
    .filter({ hasText: noteTitle })
    .filter({ has: deleteBtn });

  const count = await matching.count();
  if (count === 0) {
    return false;
  }
  return matching.last().isVisible().catch(() => false);
}

export async function openEditForNote(page, noteTitle) {
  const card = await findNoteCard(page, noteTitle);
  const editButton = card.getByRole('button', { name: /edit|update|modify/i }).first();
  await editButton.click();

  const dialogCandidate = page
    .locator('[role="dialog"], [role="alertdialog"]')
    .filter({ has: page.locator('textarea') })
    .filter({ has: page.getByRole('button', { name: /save|update|apply/i }) })
    .last();

  const deadline = Date.now() + 800;
  while (Date.now() <= deadline) {
    if ((await dialogCandidate.count()) > 0 && (await dialogCandidate.isVisible().catch(() => false))) {
      return buildEditControls('modal', dialogCandidate);
    }
    if ((await card.locator('textarea').count()) > 0 && (await card.locator('textarea').first().isVisible().catch(() => false))) {
      return buildEditControls('inline', card);
    }
    await page.waitForTimeout(50);
  }

  // Fallback for split header/body inline edit cards
  const expandedInline = card.locator('xpath=ancestor-or-self::*[.//textarea and .//button][1]');
  if ((await expandedInline.count()) > 0 && (await expandedInline.first().locator('textarea').first().isVisible().catch(() => false))) {
    return buildEditControls('inline', expandedInline.first());
  }

  throw new Error(`Edit controls (inline or modal) did not open for note "${noteTitle}"`);
}

async function buildEditControls(mode, scope) {
  const titleInput = scope
    .getByLabel(/title/i)
    .or(scope.getByPlaceholder(/title/i))
    .or(scope.locator('input[type="text"], input:not([type])').first())
    .first();

  const contentInput = scope
    .getByLabel(/content|body|note|description/i)
    .or(scope.getByPlaceholder(/content|body|write|note|description/i))
    .or(scope.locator('textarea').first())
    .first();

  const saveButton = scope.getByRole('button', { name: /save|update|apply/i }).first();

  const explicitCancel = scope.getByRole('button', { name: /cancel|discard/i });
  const cancelButton =
    (await explicitCancel.count()) > 0
      ? explicitCancel.first()
      : scope.getByRole('button', { name: /close/i }).first();

  return {
    mode,
    scope,
    titleInput,
    contentInput,
    saveButton,
    cancelButton,
  };
}

export async function findVisibleConfirmDialog(page, timeout = 3000) {
  const cancelPattern = /cancel|no|keep|close/i;
  const confirmPattern = /confirm|yes|delete|remove/i;

  const ariaDialog = page
    .locator('[role="alertdialog"], [role="dialog"]')
    .filter({ has: page.getByRole('button', { name: cancelPattern }) })
    .filter({ has: page.getByRole('button', { name: confirmPattern }) });

  const fallbackPrompt = page
    .locator('div, section, aside')
    .filter({ hasText: /are you sure|confirm.*delete|delete.*note|delete this/i })
    .filter({ has: page.getByRole('button', { name: cancelPattern }) })
    .filter({ has: page.getByRole('button', { name: confirmPattern }) });

  const deadline = Date.now() + timeout;
  while (Date.now() <= deadline) {
    if ((await ariaDialog.count()) > 0) {
      const target = ariaDialog.last();
      if (await target.isVisible().catch(() => false)) {
        return target;
      }
    }
    if ((await fallbackPrompt.count()) > 0) {
      const target = fallbackPrompt.last();
      if (await target.isVisible().catch(() => false)) {
        return target;
      }
    }
    await page.waitForTimeout(50);
  }

  return null;
}

export async function openDeleteConfirmForNote(page, noteTitle) {
  const card = await findNoteCard(page, noteTitle);
  const deleteButton = card.getByRole('button', { name: /delete|remove/i }).first();
  await deleteButton.click();

  const dialog = await findVisibleConfirmDialog(page, 4000);
  if (!dialog) {
    throw new Error(`Delete confirmation dialog did not open for note "${noteTitle}"`);
  }

  const explicitCancel = dialog.getByRole('button', { name: /cancel|no|keep/i });
  const cancelButton =
    (await explicitCancel.count()) > 0
      ? explicitCancel.first()
      : dialog.getByRole('button', { name: /close/i }).first();

  const explicitConfirm = dialog.getByRole('button', { name: /confirm|delete|remove|yes/i });
  const confirmButton = explicitConfirm.first();

  return {
    dialog,
    cancelButton,
    confirmButton,
  };
}

export async function getTitlesDomOrder(page, titles) {
  return page.evaluate((targetTitles) => {
    const root = document.querySelector('main, [role="main"]') || document.body;
    const elements = Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6, strong, p, span, div'));
    const positions = [];

    for (const title of targetTitles) {
      let foundTop = null;
      let foundIndex = null;
      for (let i = 0; i < elements.length; i += 1) {
        const el = elements[i];
        if (el.closest('form')) {
          continue;
        }
        const text = (el.textContent || '').trim();
        if (text === title || (text.includes(title) && el.children.length === 0)) {
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            foundTop = rect.top;
            foundIndex = i;
            break;
          }
        }
      }
      positions.push({ title, foundTop, foundIndex });
    }

    return positions;
  }, titles);
}
