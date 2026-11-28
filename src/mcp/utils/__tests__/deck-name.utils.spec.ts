import {
  DeckNameValidationError,
  MAX_DECK_DEPTH,
  deckPath,
  findExistingDeck,
  normalizeDeckName,
  resolveDeckTarget,
  validateDeckName,
  validateNewDeckDepth,
} from "../deck-name.utils";

function levels(count: number): string {
  return Array.from({ length: count }, (_, i) => `L${i + 1}`).join("::");
}

function withAncestors(name: string, firstId = 100): Record<string, number> {
  return Object.fromEntries(
    deckPath(name).map((deck, index) => [deck, firstId + index]),
  );
}

function catchDeckNameError(fn: () => void): DeckNameValidationError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(DeckNameValidationError);
    return error as DeckNameValidationError;
  }
  throw new Error("expected a DeckNameValidationError");
}

const SUGGESTION_HINT = (name: string) =>
  "Deck names cannot contain tabs, line breaks or other control characters; " +
  `without them this name is "${name}"`;

const GENERIC_CONTROL_HINT =
  "Deck names cannot contain tabs, line breaks or other control characters, " +
  "U+0000-U+001F and U+007F; removing them from this name leaves it blank, " +
  "empties a level or changes where its levels split, so it does not show " +
  "which deck was meant";

// eslint-disable-next-line no-control-regex
const HAS_CONTROL_CHAR = /[\u0000-\u001f\u007f]/u;

function controlError(name: string): DeckNameValidationError {
  const error = catchDeckNameError(() => validateDeckName(name));
  expect(error.deckName).toBe(name);
  expect(error.message).not.toMatch(HAS_CONTROL_CHAR);
  expect(error.hint).not.toMatch(HAS_CONTROL_CHAR);
  return error;
}

describe("deck-name.utils", () => {
  it("limits new decks to 10 levels", () => {
    expect(MAX_DECK_DEPTH).toBe(10);
  });

  describe("validateDeckName", () => {
    it.each(["Spanish", "Spanish::Verbs::Irregular", "Español::日本語"])(
      "accepts %p",
      (name) => {
        expect(() => validateDeckName(name)).not.toThrow();
      },
    );

    it("does not check depth", () => {
      expect(() => validateDeckName(levels(15))).not.toThrow();
    });

    it("treats a single colon inside a level as part of the name", () => {
      expect(() => validateDeckName("A:B::C")).not.toThrow();
      expect(deckPath("A:B::C")).toEqual(["A:B", "A:B::C"]);
    });

    it.each(["", "   ", "::", ":", " : ", ":::", "\u00a0", "\u3000::"])(
      "rejects the blank name %p",
      (name) => {
        const error = catchDeckNameError(() => validateDeckName(name));
        expect(error.message).toBe("Deck name cannot be empty");
        expect(error.hint).toBe(
          "A deck name is required, e.g. 'Spanish' or 'Spanish::Verbs'",
        );
        expect(error.deckName).toBe(name);
      },
    );

    it.each([
      ["::Verbs", "Deck name level 1 of 2 is empty"],
      ["Spanish::::Verbs", "Deck name level 2 of 3 is empty"],
      ["Spanish::", "Deck name level 2 of 2 is empty"],
      ["Spanish::   ::Verbs", "Deck name level 2 of 3 is empty"],
      ["Spanish::\u3000", "Deck name level 2 of 2 is empty"],
      ["Spanish:::", "Deck name level 2 of 2 is empty"],
      ["A::B::C::", "Deck name level 4 of 4 is empty"],
    ])("rejects %p with an empty level", (name, message) => {
      const error = catchDeckNameError(() => validateDeckName(name));
      expect(error.message).toBe(message);
      expect(error.hint).toBe(
        "Every level between \"::\" separators needs a name, e.g. 'Spanish::Verbs', not 'Spanish::::Verbs'",
      );
      expect(error.deckName).toBe(name);
    });

    const controlChars = [
      ...Array.from({ length: 0x20 }, (_, code) => String.fromCharCode(code)),
      "\x7f",
    ];

    it.each(controlChars.map((char) => [char.charCodeAt(0), char] as const))(
      "rejects control character %i",
      (code, char) => {
        const error = controlError(`Spanish${char}::Verbs`);
        expect(error.message).toBe(
          `Deck name level 1 of 2 contains control character U+${code
            .toString(16)
            .toUpperCase()
            .padStart(4, "0")}`,
        );
        expect(error.hint).toBe(SUGGESTION_HINT("Spanish::Verbs"));
      },
    );

    it("rejects a trailing newline and suggests the cleaned name", () => {
      const error = controlError("Spanish::Verbs\n");
      expect(error.message).toBe(
        "Deck name level 2 of 2 contains control character U+000A",
      );
      expect(error.hint).toBe(SUGGESTION_HINT("Spanish::Verbs"));
    });

    it("rejects a tab inside a level", () => {
      const error = controlError("Span\tish");
      expect(error.message).toBe(
        "Deck name level 1 of 1 contains control character U+0009",
      );
      expect(error.hint).toBe(SUGGESTION_HINT("Spanish"));
    });

    it("does not suggest a name whose levels would split differently", () => {
      // Anki splits on "::" before stripping \x01, so it would store a
      // one-level deck; the cleaned "A::B" is not what the caller asked for.
      const hidden = controlError("A:\x01:B");
      expect(hidden.message).toBe(
        "Deck name level 1 of 1 contains control character U+0001",
      );
      expect(hidden.hint).toBe(GENERIC_CONTROL_HINT);

      expect(controlError("A:\x01::B").hint).toBe(GENERIC_CONTROL_HINT);
    });

    it.each(["\n", "\t\r", " \x01 ", ":\x7f:"])(
      "does not suggest a name for %p, which is blank once cleaned",
      (name) => {
        const error = controlError(name);
        expect(error.message).toMatch(/^Deck name level 1 of /);
        expect(error.hint).toBe(GENERIC_CONTROL_HINT);
      },
    );

    it("does not suggest a name with a level that is empty once cleaned", () => {
      const error = controlError("Spanish::\t::Verbs");
      expect(error.message).toBe(
        "Deck name level 2 of 3 contains control character U+0009",
      );
      expect(error.hint).toBe(GENERIC_CONTROL_HINT);
    });

    it("reports the first control character and its level", () => {
      const first = controlError("A\x7f::B\x01");
      expect(first.message).toBe(
        "Deck name level 1 of 2 contains control character U+007F",
      );
      expect(first.hint).toBe(SUGGESTION_HINT("A::B"));

      expect(controlError("A::B::C\x1f::D\x01").message).toBe(
        "Deck name level 3 of 4 contains control character U+001F",
      );
    });

    it.each(["\t", "\n", "Spanish::\t", "Spanish::\x01::Verbs"])(
      "reports the control character in %p before a blank name or empty level",
      (name) => {
        expect(controlError(name).message).toContain("control character");
      },
    );

    it.each(["\x80", "\x9f", "\u200b", "\ufeff"])(
      "accepts the non-ASCII character %p",
      (char) => {
        expect(() => validateDeckName(`A${char}B`)).not.toThrow();
      },
    );
  });

  describe("validateNewDeckDepth", () => {
    it("accepts 10 levels", () => {
      expect(() => validateNewDeckDepth(levels(10))).not.toThrow();
    });

    it("counts only double colons as separators", () => {
      expect(() =>
        validateNewDeckDepth(levels(11).split("::").join(":")),
      ).not.toThrow();
    });

    it("rejects 11 levels", () => {
      const name = levels(11);
      const error = catchDeckNameError(() => validateNewDeckDepth(name));
      expect(error.message).toBe(
        "Deck name has 11 levels; a new deck can have at most 10",
      );
      expect(error.hint).toBe(
        'No deck with this name exists, and a deck that has to be created can have at most 10 "::"-separated levels (given: 11). An existing deck of any depth can be used',
      );
      expect(error.deckName).toBe(name);
    });
  });

  describe("deckPath", () => {
    it("lists every level as a full name", () => {
      expect(deckPath("Spanish")).toEqual(["Spanish"]);
      expect(deckPath("Spanish::Verbs::Irregular")).toEqual([
        "Spanish",
        "Spanish::Verbs",
        "Spanish::Verbs::Irregular",
      ]);
    });
  });

  describe("normalizeDeckName", () => {
    it("trims whitespace and colons around each level", () => {
      expect(normalizeDeckName("  A  ::  B:  ")).toBe("A::B");
      expect(normalizeDeckName(":Foo:")).toBe("Foo");
      expect(normalizeDeckName("A:::B")).toBe("A::B");
    });

    it("keeps a single colon inside a level", () => {
      expect(normalizeDeckName("A::Verbs:Irregular")).toBe(
        "A::Verbs:Irregular",
      );
    });
  });

  describe("findExistingDeck", () => {
    it("matches case-insensitively and returns the stored spelling", () => {
      expect(
        findExistingDeck({ "Lang::Spanish": 5 }, " lang :: SPANISH "),
      ).toEqual(["Lang::Spanish", 5]);
    });

    it("returns undefined when nothing matches", () => {
      expect(findExistingDeck({ Lang: 5 }, "Lang::Spanish")).toBeUndefined();
    });
  });

  describe("resolveDeckTarget", () => {
    it("returns undefined for a new deck within the limit", () => {
      expect(resolveDeckTarget(levels(10), {})).toBeUndefined();
    });

    it("rejects a new deck deeper than the limit", () => {
      const error = catchDeckNameError(() => resolveDeckTarget(levels(11), {}));
      expect(error.message).toBe(
        "Deck name has 11 levels; a new deck can have at most 10",
      );
    });

    it("accepts an existing deck deeper than the limit, case-insensitively", () => {
      const name = levels(15);
      const decks = withAncestors(name);
      expect(resolveDeckTarget(name, decks)).toEqual([name, decks[name]]);
      expect(resolveDeckTarget(name.toLowerCase(), decks)).toEqual([
        name,
        decks[name],
      ]);
    });

    it("rejects a new 11-level deck even when its 10-level parent exists", () => {
      const parent = levels(10);
      const error = catchDeckNameError(() =>
        resolveDeckTarget(`${parent}::L11`, withAncestors(parent)),
      );
      expect(error.message).toContain("11 levels");
    });
  });
});
