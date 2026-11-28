import { toCssSelector } from "../types";

const pointsOnlyTo = (selector: string, element: Element) => {
  const matches = document.querySelectorAll(selector);

  return matches.length === 1 && matches[0] === element;
};

const stepFor = (element: Element) => {
  const tag = CSS.escape(element.localName);
  const { parentElement } = element;

  if (!parentElement) {
    return tag;
  }

  const sameTag = [...parentElement.children].filter(
    (sibling) => sibling.localName === element.localName
  );

  if (sameTag.length === 1) {
    return tag;
  }

  return `${tag}:nth-of-type(${sameTag.indexOf(element) + 1})`;
};

export const uniqueSelector = (element: Element) => {
  const steps: string[] = [];

  for (
    let current: Element | null = element;
    current;
    current = current.parentElement
  ) {
    if (current.id) {
      const byId = `#${CSS.escape(current.id)}`;

      if (pointsOnlyTo(byId, current)) {
        steps.unshift(byId);
        break;
      }
    }

    steps.unshift(stepFor(current));

    if (pointsOnlyTo(steps.join(" > "), element)) {
      break;
    }
  }

  return toCssSelector(steps.join(" > "));
};
