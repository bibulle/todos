// Rendu Markdown des notes (#28) : marked (syntaxe GitHub) puis nettoyage DOMPurify.
import DOMPurify from 'dompurify';
import { Marked } from 'marked';

const md = new Marked({ gfm: true, breaks: true });

let hooked = false;
function hook(): void {
  if (hooked) return;
  hooked = true;
  // Liens : nouvel onglet, sans transmettre la page d'origine.
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A' && node.getAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
    // Cases à cocher des listes de tâches : affichage seul.
    if (node.tagName === 'INPUT') node.setAttribute('disabled', '');
  });
}

/** Markdown → HTML sûr (scripts, attributs d'événement, javascript: … retirés). */
export function renderMarkdown(text: string): string {
  hook();
  const html = md.parse(text ?? '', { async: false }) as string;
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'iframe'],
    ADD_ATTR: ['target'],
  });
}
