import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { lab, recordView } from "./fixtures.ts";
import {
  cards,
  cells,
  DATE,
  fact,
  json,
  open,
  panel,
  reset,
  type Setup,
  SURFACES,
  sheet,
} from "./testing.ts";

afterEach(reset);

const EMPTY = recordView({ labs: [], scans: [], measurements: [], coverage: [] });

/** The Record page, once it is on screen. */
async function openRecord(view = recordView(), setup: Setup = {}) {
  const app = open("/record", { record: view }, setup);
  await screen.findByRole("heading", { level: 1, name: "Record" });
  return { ...app, user: userEvent.setup() };
}

describe("Record: the blood test that opens the page", () => {
  it.each(SURFACES)(
    "opens on the %s with how many results sit where, then each that needs a look",
    async (on) => {
      // Arrange and act
      await openRecord(recordView(), { on });
      const test = await panel("Blood test, 3 October 2026");

      // Assert: the lead counts them; the card draws the split.
      expect(cards()[0]).toBe("Blood test, 3 October 2026");
      expect(
        screen.getByText(
          "Blood test of 3 October 2026: 1 below range, 1 inside but near an edge, of 3 results.",
        ),
      ).toBeInTheDocument();
      expect(
        test.getByRole("img", { name: "1 outside the range, 1 near an edge, 1 in range" }),
      ).toBeInTheDocument();
      // Only the two that need a look are listed, the one outside its range in the state's colour.
      const list = within(test.getByRole("list", { name: "Results outside their range or near its edge" }));
      const [first, second, ...rest] = list.getAllByRole("listitem");
      expect(rest).toHaveLength(0);
      expect(first).toHaveAttribute("data-tone", "out");
      expect(first).toHaveTextContent("Ferritin");
      expect(first).toHaveTextContent("18 ug/L");
      expect(first).toHaveTextContent("Iron stores are low.");
      expect(second).not.toHaveAttribute("data-tone");
      expect(second).toHaveTextContent("Sodium");
      expect(test.getByText("Is an iron supplement right for me?")).toBeInTheDocument();
      expect(test.getByText("Vitamin D")).toBeInTheDocument();
      expect(test.getByText(/is not a diagnosis; your doctor decides/)).toBeInTheDocument();
    },
  );

  it("keeps all results in a sheet, by the panels of the laboratory", async () => {
    await openRecord();
    const all = sheet("All 3 results: show as a table", await panel("Blood test, 3 October 2026"));
    expect(cells(all)).toEqual([
      ["Test", "Result", "Lab range", "Where it sits"],
      ["Iron Iron stores are low."],
      ["Ferritin", "18 ug/L", "30-300", "low"],
      ["Salts"],
      ["Sodium", "145 mmol/L", "133-146", "near high"],
      ["Potassium", "4.2 mmol/L", "3.5-5.3", "in range"],
    ]);
  });

  it("says in the lead that every result is in range, with nothing listed", async () => {
    await openRecord(recordView({ labs: [{ ...lab, outside: 0, near: 0, flagged: [] }] }));
    expect(screen.getByText("Blood test of 3 October 2026: all 3 results are in range.")).toBeInTheDocument();
    const test = await panel("Blood test, 3 October 2026");
    expect(test.queryByRole("list", { name: /near its edge$/ })).toBeNull();
  });

  it("says nothing good of a result that came without a range", async () => {
    // Arrange and act: one result, and nobody typed the laboratory's range.
    const one = { ...lab, outside: 0, near: 0, inside: 0, unjudged: 1, total: 1, flagged: [] };
    await openRecord(recordView({ labs: [one] }));

    // Assert
    expect(
      screen.getByText("Blood test of 3 October 2026: 1 without a range, of 1 result."),
    ).toBeInTheDocument();
    const test = await panel("Blood test, 3 October 2026");
    expect(test.getByRole("img", { name: "1 without a range" })).toBeInTheDocument();
    expect(test.queryByText(/in range/)).toBeNull();
  });

  it("says what belongs here while there is nothing, and offers the three ways to add it", async () => {
    // Arrange and act
    await openRecord(EMPTY);

    // Assert
    expect(
      screen.getByText("Blood tests, body scans and measurements, kept in one place."),
    ).toBeInTheDocument();
    expect(cards()).toEqual(["Measurements", "Body scans", "What Dincharya holds"]);
    const tape = await panel("Measurements");
    expect(tape.getByText(/^No measurement yet\./)).toBeInTheDocument();
    expect(tape.queryByRole("button")).toBeNull();
    expect((await panel("Body scans")).getByText("No scan yet.")).toBeInTheDocument();
    for (const name of ["Blood test", "Tape", "Scan"])
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-haspopup", "dialog");
  });
});

describe("Record: the measurements, the scans and what is held", () => {
  it("shows the newest length of each place, and its change since the one before", async () => {
    await openRecord();
    const tape = await panel("Measurements");
    const waist = fact("Waist, midway between rib and hip", tape);
    expect(waist.getByText("88.0")).toBeInTheDocument();
    expect(waist.getByText("28 Nov, -2.5 cm")).toBeInTheDocument();
    expect(fact("Hip", tape).getByText("3 Oct")).toBeInTheDocument();
  });

  it("leads from the scans to the Body page", async () => {
    await openRecord();
    const scans = await panel("Body scans");
    expect(scans.getByText(/The latest on 18 Nov\./)).toBeInTheDocument();
    expect(scans.getByRole("link", { name: "See them on Body" })).toHaveAttribute("href", "/body");
  });

  it("says how far back each signal goes, or that there is none yet", async () => {
    await openRecord();
    const held = await panel("What Dincharya holds");
    expect(held.getAllByRole("listitem").map((x) => x.textContent)).toEqual([
      "Sleep90 days since 1 Sept",
      "Blood testsnone yet",
    ]);
  });
});

describe("Record: taking a record away", () => {
  const removed = (id: string) => ({ [`DELETE /api/records/${id}`]: () => json({ deleted: true }) });

  it("removes a measurement for good only after a second tap", async () => {
    // Arrange
    const { user, sent } = await openRecord(recordView(), { answers: removed("m3") });
    const all = sheet("All measurements: show as a table", await panel("Measurements"));
    const row = within(all.getByRole("row", { name: /^Hip/ }));

    // Act and assert: the first tap asks, and Keep takes the question back.
    await user.click(row.getByRole("button", { name: "Remove Hip of Sat 3 Oct" }));
    expect(sent()).toEqual([]);
    await user.click(row.getByRole("button", { name: "Keep" }));
    expect(row.queryByRole("button", { name: "Remove for good" })).toBeNull();
    expect(sent()).toEqual([]);
    // The second tap removes that record and no other.
    await user.click(row.getByRole("button", { name: "Remove Hip of Sat 3 Oct" }));
    await user.click(row.getByRole("button", { name: "Remove for good" }));
    await waitFor(() =>
      expect(sent().map((a) => `${a.method} ${a.path}`)).toEqual(["DELETE /api/records/m3"]),
    );
  });

  it("asks for one record at a time, so that a second tap cannot hit another", async () => {
    const { user } = await openRecord();
    const all = sheet("All measurements: show as a table", await panel("Measurements"));
    await user.click(all.getByRole("button", { name: "Remove Hip of Sat 3 Oct" }));
    expect(all.getAllByRole("button", { name: "Remove for good" })).toHaveLength(1);
    expect(all.getAllByRole("button", { name: /^Remove Waist/ })).toHaveLength(2);
  });

  it("removes a blood test in the same way, and the page then shows what is left", async () => {
    // Arrange: the portal has no blood test once it is removed.
    let there = true;
    const { user, sent } = await openRecord(recordView(), {
      answers: {
        "GET /api/record": () => json(there ? recordView() : EMPTY),
        [`DELETE /api/records/${lab.id}`]: () => {
          there = false;
          return json({ deleted: true });
        },
      },
    });
    const all = sheet("All 3 results: show as a table", await panel("Blood test, 3 October 2026"));

    // Act
    await user.click(all.getByRole("button", { name: "Remove the blood test of 3 October 2026" }));
    expect(sent()).toEqual([]);
    await user.click(all.getByRole("button", { name: "Remove for good" }));

    // Assert
    await waitFor(() => expect(screen.queryByText("Blood test, 3 October 2026")).toBeNull());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent()).toHaveLength(1);
  });
});

describe("Record: a tape measurement", () => {
  it("starts from the last length of the place, one tap at a time, and saves it for that place", async () => {
    // Arrange
    const { user, sent } = await openRecord(recordView(), {
      answers: { "POST /api/records/measurement": () => json({ id: "m9" }) },
    });
    const form = sheet("Tape");
    expect(form.getByText("Last time 88.0 cm")).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Add measurement" })).toBeDisabled();

    // Act: the hip; the first tap stands on the last length, the second is half a centimetre less.
    await user.click(form.getByRole("radio", { name: "Hip" }));
    expect(form.getByText("Last time 99.0 cm")).toBeInTheDocument();
    await user.click(form.getByRole("button", { name: "Length: less" }));
    await user.click(form.getByRole("button", { name: "Length: less" }));
    expect(form.getByLabelText("Length")).toHaveValue(98.5);
    fireEvent.change(form.getByLabelText("Date"), { target: { value: "2026-12-01" } });
    await user.click(form.getByRole("button", { name: "Add measurement" }));

    // Assert: it is saved, the button says so, and the field is empty for the next one.
    expect(await form.findByRole("button", { name: "Saved" })).toBeInTheDocument();
    expect(sent()).toMatchObject([
      { path: "/api/records/measurement", body: { date: "2026-12-01", site: "hip", cm: 98.5 } },
    ]);
    expect(form.getByLabelText("Length")).toHaveValue(null);
  });

  it("says how to measure the waist midway, and only there", async () => {
    const { user } = await openRecord(EMPTY);
    const form = sheet("Tape");
    expect(form.getByText(/^Measure midway between the lowest rib/)).toBeInTheDocument();
    expect(form.queryByText(/^Last time/)).toBeNull();
    await user.click(form.getByRole("radio", { name: "Neck" }));
    expect(form.queryByText(/^Measure midway/)).toBeNull();
  });

  it("keeps what was typed and says why when the portal refuses it", async () => {
    // Arrange
    const { user } = await openRecord(EMPTY, {
      answers: { "POST /api/records/measurement": () => json({ error: "The date is in the future." }, 400) },
    });
    const form = sheet("Tape");
    await user.type(form.getByLabelText("Length"), "88");

    // Act
    await user.click(form.getByRole("button", { name: "Add measurement" }));

    // Assert
    expect(await form.findByRole("alert")).toHaveTextContent("The date is in the future.");
    expect(form.getByLabelText("Length")).toHaveValue(88);
  });

  it("sends no length that cannot be right", async () => {
    // Arrange: the browser's own check is passed over, as a browser without one would.
    const { user, sent } = await openRecord(EMPTY);
    const form = sheet("Tape");
    await user.type(form.getByLabelText("Length"), "8");

    // Act
    fireEvent.submit(form.getByLabelText("Length").closest("form") as HTMLFormElement);

    // Assert
    expect(form.getByRole("alert")).toHaveTextContent("Enter a length between 10 and 300 cm.");
    expect(sent()).toEqual([]);
  });
});

describe("Record: a blood test", () => {
  /** The fields of the result in this place of the form. */
  const result = (form: ReturnType<typeof sheet>, i: number) => {
    const row = within(form.getAllByRole("listitem")[i] as HTMLElement);
    const field = (label: string) => row.getByLabelText(label);
    return {
      test: field(i ? `Test ${i + 1}` : "Test"),
      value: field("Result"),
      unit: field("Unit"),
      low: field("Normal from"),
      high: field("to"),
    };
  };

  it("saves several results with the ranges of the laboratory, a missing one as none", async () => {
    // Arrange
    const { user, sent } = await openRecord(EMPTY, {
      answers: { "POST /api/records/lab": () => json({ id: "lab-1", results: 2 }) },
    });
    const form = sheet("Blood test");
    expect(form.getByRole("button", { name: "Add result" })).toBeDisabled();

    // Act: a common test brings its unit; a second result has a unit of its own and one limit.
    await user.type(form.getByLabelText("Where"), "Test clinic");
    await user.type(result(form, 0).test, "Ferritin");
    expect(result(form, 0).unit).toHaveValue("ug/L");
    await user.type(result(form, 0).value, "45.5");
    await user.type(result(form, 0).low, "30");
    await user.type(result(form, 0).high, "300");
    await user.click(form.getByRole("button", { name: "Another result" }));
    await user.type(result(form, 1).test, "Zinc");
    await user.type(result(form, 1).value, "12");
    await user.type(result(form, 1).unit, "umol/L");
    await user.type(result(form, 1).high, "18");
    await user.click(form.getByRole("button", { name: "Add 2 results" }));

    // Assert
    expect(await form.findByRole("button", { name: "Saved" })).toBeInTheDocument();
    expect(sent()).toMatchObject([
      {
        path: "/api/records/lab",
        body: {
          date: DATE,
          source: "Test clinic",
          results: [
            { test: "Ferritin", value: 45.5, unit: "ug/L", low: 30, high: 300 },
            { test: "Zinc", value: 12, unit: "umol/L", low: null, high: 18 },
          ],
        },
      },
    ]);
    // The form is empty for the next test, and keeps the day and the place.
    expect(form.getAllByRole("listitem")).toHaveLength(1);
    expect(result(form, 0).test).toHaveValue("");
    expect(form.getByLabelText("Where")).toHaveValue("Test clinic");
  });

  it("keeps what was corrected while the first version was on its way", async () => {
    // Arrange: a save that waits for the server.
    let done: (r: Response) => void = () => {};
    const { user, sent } = await openRecord(EMPTY, {
      answers: { "POST /api/records/lab": () => new Promise<Response>((ok) => (done = ok)) },
    });
    const form = sheet("Blood test");
    await user.type(result(form, 0).test, "Ferritin");
    await user.type(result(form, 0).value, "45");
    await user.click(form.getByRole("button", { name: "Add result" }));
    await waitFor(() => expect(sent()).toHaveLength(1));

    // Act: a digit is added, then the server answers.
    await user.type(result(form, 0).value, "0");
    done(json({ id: "lab-1", results: 1 }));

    // Assert: the server has 45, and 450 is still here to be saved.
    expect(await form.findByRole("button", { name: "Saved" })).toBeInTheDocument();
    expect(result(form, 0).test).toHaveValue("Ferritin");
    expect(result(form, 0).value).toHaveValue(450);
  });

  it("keeps a result that is not complete, because it was not sent", async () => {
    // Arrange: one result with its value, and a value without the name of its test.
    const { user, sent } = await openRecord(EMPTY, {
      answers: { "POST /api/records/lab": () => json({ id: "lab-1", results: 1 }) },
    });
    const form = sheet("Blood test");
    await user.type(result(form, 0).test, "Ferritin");
    await user.type(result(form, 0).value, "45");
    await user.click(form.getByRole("button", { name: "Another result" }));
    await user.type(result(form, 1).value, "12");

    // Act
    await user.click(form.getByRole("button", { name: "Add result" }));

    // Assert: only the complete one went out; the other is still there to finish.
    expect(await form.findByRole("button", { name: "Saved" })).toBeInTheDocument();
    expect(sent()[0]?.body).toMatchObject({ results: [{ test: "Ferritin", value: 45 }] });
    expect(form.getAllByRole("listitem")).toHaveLength(1);
    expect(result(form, 0).test).toHaveValue("");
    expect(result(form, 0).value).toHaveValue(12);
  });

  it("leaves a unit that was typed as it is", async () => {
    const { user } = await openRecord(EMPTY);
    const form = sheet("Blood test");
    await user.type(result(form, 0).unit, "ng/mL");
    await user.type(result(form, 0).test, "Ferritin");
    expect(result(form, 0).unit).toHaveValue("ng/mL");
  });

  it("names the result whose range is the wrong way round, and sends nothing", async () => {
    // Arrange
    const { user, sent } = await openRecord(EMPTY);
    const form = sheet("Blood test");
    await user.type(result(form, 0).test, "Ferritin");
    await user.type(result(form, 0).value, "45");
    await user.type(result(form, 0).low, "300");
    await user.type(result(form, 0).high, "30");

    // Act
    await user.click(form.getByRole("button", { name: "Add result" }));

    // Assert: what was typed is still there to put right.
    expect(form.getByRole("alert")).toHaveTextContent(
      "Ferritin: the lowest normal value is above the highest.",
    );
    expect(sent()).toEqual([]);
    expect(result(form, 0).value).toHaveValue(45);
  });

  it("keeps what was typed when the portal refuses it", async () => {
    const { user } = await openRecord(EMPTY, {
      answers: { "POST /api/records/lab": () => json({ error: "The date is in the future." }, 400) },
    });
    const form = sheet("Blood test");
    await user.type(result(form, 0).test, "Ferritin");
    await user.type(result(form, 0).value, "45");
    await user.click(form.getByRole("button", { name: "Add result" }));
    expect(await form.findByRole("alert")).toHaveTextContent("The date is in the future.");
    expect(result(form, 0).test).toHaveValue("Ferritin");
  });
});

describe("Record: an InBody file", () => {
  const TEXT = "Date,Weight\n20261121080000,81.6";
  const file = () => new File([TEXT], "inbody.csv", { type: "text/csv" });

  it("imports the file that was picked, and says how many scans came in", async () => {
    // Arrange
    const { user, sent } = await openRecord(EMPTY, {
      answers: { "POST /api/records/inbody": () => json({ imported: 2 }) },
    });
    const form = sheet("Scan");
    expect(form.getByText("Choose the InBody export")).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Import scans" })).toBeDisabled();

    // Act
    await user.upload(form.getByLabelText("InBody export"), file());
    expect(await form.findByText("inbody.csv")).toBeInTheDocument();
    const button = form.getByRole("button", { name: "Import scans" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);

    // Assert
    expect(await form.findByRole("status")).toHaveTextContent("2 scans imported. They are on the Body page.");
    expect(sent()).toMatchObject([{ path: "/api/records/inbody", body: { text: TEXT } }]);
    expect(form.getByText("Choose the InBody export")).toBeInTheDocument();
  });

  it("takes a file that is dropped on it", async () => {
    await openRecord(EMPTY);
    const form = sheet("Scan");
    fireEvent.drop(form.getByText("or drop it here").closest("label") as HTMLElement, {
      dataTransfer: { files: [file()] },
    });
    expect(await form.findByText("inbody.csv")).toBeInTheDocument();
    expect(form.getByText("Ready to import")).toBeInTheDocument();
  });

  it("says what is wrong with a file that is no InBody export, and how to put it right", async () => {
    // Arrange
    const { user } = await openRecord(EMPTY, {
      answers: {
        "POST /api/records/inbody": () =>
          json({ error: "not an InBody export: no Date or Weight column" }, 400),
      },
    });
    const form = sheet("Scan");
    await user.upload(form.getByLabelText("InBody export"), file());
    const button = form.getByRole("button", { name: "Import scans" });
    await waitFor(() => expect(button).toBeEnabled());

    // Act
    await user.click(button);

    // Assert
    expect(await form.findByRole("alert")).toHaveTextContent(
      "not an InBody export: no Date or Weight column. Use the whole export, header row included.",
    );
    expect(form.getByText("inbody.csv")).toBeInTheDocument();
  });
});

describe("Record: the day of a new record", () => {
  it.each(["Blood test", "Tape"])(
    "is the person's own day in the form '%s', wherever the browser is",
    async (name) => {
      // Arrange: the portal says that it is 2 December where the person is.
      await openRecord(EMPTY);

      // Act
      const date = sheet(name).getByLabelText(/^Date/);

      // Assert: that day is filled in, and it is the last one that can be picked.
      expect(date).toHaveValue(DATE);
      expect(date).toHaveAttribute("max", DATE);
    },
  );
});

describe("Record: a write that outlives the page", () => {
  it("goes to the person who was on screen when it was started", async () => {
    // Arrange: Maya is on screen.
    const { user, sent } = await openRecord(recordView(), {
      people: { you: "maya" },
      answers: { "POST /api/records/measurement": () => json({ id: "m9" }) },
    });
    const form = sheet("Tape");
    await user.type(form.getByLabelText("Length"), "80");

    // Act
    await user.click(form.getByRole("button", { name: "Add measurement" }));

    // Assert
    await waitFor(() => expect(sent()).toMatchObject([{ person: "maya" }]));
  });
});
