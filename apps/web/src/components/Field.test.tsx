import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Choice, Fields, NumberField, SaveButton, Switch, TextField } from "./Field.tsx";

const less = (label: string) => fireEvent.click(screen.getByRole("button", { name: `${label}: less` }));
const more = (label: string) => fireEvent.click(screen.getByRole("button", { name: `${label}: more` }));
const field = (label: string) => screen.getByRole("spinbutton", { name: label }) as HTMLInputElement;

/** A page that keeps the number as it was typed. */
function GoalWeight({ onType }: { onType: (x: string) => void }) {
  const [v, setV] = useState("");
  return (
    <NumberField
      label="Goal weight"
      step={0.5}
      value={v}
      onChange={(x) => {
        onType(x);
        setV(x);
      }}
    />
  );
}

describe("NumberField: one tap is one step", () => {
  it("goes up and down by the step, with the decimals of the step", () => {
    // Arrange: 0.1 + 0.2 is not 0.3 for a computer; the field must not show that.
    render(<NumberField label="Loss a week" step={0.1} defaultValue="0.2" />);

    // Act and assert
    more("Loss a week");
    expect(field("Loss a week").value).toBe("0.3");
    less("Loss a week");
    less("Loss a week");
    expect(field("Loss a week").value).toBe("0.1");
  });

  it("moves by exactly one step from a number with more decimals than the step has", () => {
    render(
      <>
        <NumberField label="Height" step={1} defaultValue="172.5" />
        <NumberField label="Goal weight" step={0.5} defaultValue="82.25" />
      </>,
    );
    more("Height");
    expect(field("Height").value).toBe("173.5");
    less("Height");
    less("Height");
    expect(field("Height").value).toBe("171.5");
    more("Goal weight");
    expect(field("Goal weight").value).toBe("82.75");
  });

  it("stops at the bounds", () => {
    render(<NumberField label="Sleep need" step={0.25} min={6} max={10} defaultValue="9.75" />);
    more("Sleep need");
    more("Sleep need");
    more("Sleep need");
    expect(field("Sleep need").value).toBe("10");
    for (let i = 0; i < 20; i++) less("Sleep need");
    expect(field("Sleep need").value).toBe("6");
  });

  it("never rounds a bound with decimals to a number outside it", () => {
    render(<NumberField label="Waist" step={1} min={40.5} max={90.5} defaultValue="90" />);
    more("Waist");
    expect(field("Waist").value).toBe("90.5");
  });

  it("comes back to the nearest bound from a number typed outside it", () => {
    render(<NumberField label="Steps a day" step={500} min={1000} max={40000} defaultValue="90000" />);
    less("Steps a day");
    expect(field("Steps a day").value).toBe("40000");
  });

  it("starts an empty field where it is told to, else at its least value, else at zero", () => {
    render(
      <>
        <NumberField label="Heart rate" start={190} min={120} max={230} />
        <NumberField label="Height" min={100} />
        <NumberField label="Count" />
      </>,
    );
    more("Heart rate");
    less("Height");
    more("Count");
    expect(field("Heart rate").value).toBe("190");
    expect(field("Height").value).toBe("100");
    expect(field("Count").value).toBe("0");
  });

  it("keeps the minus and the plus out of the tab order: the arrow keys do the same in the field", async () => {
    const user = userEvent.setup();
    render(<NumberField label="Height" defaultValue="170" />);
    await user.tab();
    expect(field("Height")).toHaveFocus();
    await user.tab();
    expect(document.body).toHaveFocus();
  });
});

describe("NumberField: what is typed", () => {
  it("gives every keystroke to the page as text, so that half a number stays as it is", async () => {
    // Arrange
    const user = userEvent.setup();
    const typed: string[] = [];
    render(<GoalWeight onType={(x) => typed.push(x)} />);

    // Act
    await user.type(field("Goal weight"), "71.5");

    // Assert: typing is not corrected to the bounds or to the step.
    expect(field("Goal weight").value).toBe("71.5");
    expect(typed.at(-1)).toBe("71.5");
    await user.clear(field("Goal weight"));
    expect(typed.at(-1)).toBe("");
  });

  it("shows the page's value and not its own, and tells the page about a tap", () => {
    const onChange = vi.fn();
    const { rerender } = render(<NumberField label="Steps" step={500} value={9000} onChange={onChange} />);
    more("Steps");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("9500");
    // The page has not taken the new number, so the field still shows the page's.
    expect(field("Steps").value).toBe("9000");
    rerender(<NumberField label="Steps" step={500} value={9500} onChange={onChange} />);
    expect(field("Steps").value).toBe("9500");
  });

  it("is empty for a value that is not there, and has no unit then", () => {
    const { container, rerender } = render(<NumberField label="Weight" unit="kg" value={null} />);
    expect(field("Weight").value).toBe("");
    expect(field("Weight")).toHaveAttribute("placeholder", "-");
    expect(container).not.toHaveTextContent("kg");
    rerender(<NumberField label="Weight" unit="kg" value={Number.NaN} placeholder="none" />);
    expect(field("Weight").value).toBe("");
    expect(field("Weight")).toHaveAttribute("placeholder", "none");
    rerender(<NumberField label="Weight" unit="kg" value={70} />);
    expect(container).toHaveTextContent("kg");
  });

  it("asks a phone for the keys it needs: digits, or digits with a decimal point", () => {
    render(
      <>
        <NumberField label="Steps" step={500} defaultValue="9000" />
        <NumberField label="Weight" step={0.5} defaultValue="70" />
        <NumberField label="Height" step={1} defaultValue="172.5" />
      </>,
    );
    expect(field("Steps")).toHaveAttribute("inputmode", "numeric");
    expect(field("Weight")).toHaveAttribute("inputmode", "decimal");
    expect(field("Height")).toHaveAttribute("inputmode", "decimal");
  });

  it("goes with its form under its name", () => {
    const { container } = render(
      <form>
        <NumberField label="Height" name="heightCm" defaultValue="170" required />
      </form>,
    );
    more("Height");
    const sent = new FormData(container.querySelector("form") as HTMLFormElement);
    expect(sent.get("heightCm")).toBe("171");
    expect(field("Height")).toBeRequired();
  });
});

describe("a value that is wrong", () => {
  it("marks the field and ties it to the words of what is wrong", () => {
    render(
      <NumberField
        id="height"
        label="Height"
        value={30}
        hint="Without shoes."
        error="Height must be between 100 and 230 cm."
        errorId="height-error"
      />,
    );
    expect(field("Height")).toBeInvalid();
    expect(field("Height")).toHaveAccessibleDescription("Height must be between 100 and 230 cm.");
    // The words of what is wrong take the place of the hint.
    expect(screen.queryByText("Without shoes.")).toBeNull();
  });

  it("ties a field to its words also when the page gives them no id", () => {
    render(
      <>
        <NumberField label="Height" value={30} error="Too small." />
        <TextField label="Name" defaultValue="" error="Enter a name." />
      </>,
    );
    expect(field("Height")).toHaveAccessibleDescription("Too small.");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveAccessibleDescription("Enter a name.");
  });

  it("ties a second field to the words that the first one shows", () => {
    render(
      <Fields>
        <NumberField label="From" value={2} error="The lower one first." errorId="loss" invalid />
        <NumberField label="Up to" value={1} errorId="loss" invalid />
      </Fields>,
    );
    expect(screen.getAllByText("The lower one first.")).toHaveLength(1);
    expect(field("Up to")).toBeInvalid();
    expect(field("Up to")).toHaveAccessibleDescription("The lower one first.");
  });

  it("says nothing of a value that is right", () => {
    render(
      <>
        <NumberField label="Height" value={170} hint="Without shoes." errorId="height-error" />
        <TextField label="Name" defaultValue="Alex" hint="As the page greets you." />
      </>,
    );
    expect(field("Height")).toBeValid();
    expect(field("Height")).not.toHaveAttribute("aria-describedby");
    expect(screen.getByText("Without shoes.")).toBeInTheDocument();
    expect(screen.getByText("As the page greets you.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Name" })).not.toHaveAttribute("aria-invalid");
  });
});

describe("TextField", () => {
  it("is a labelled input that passes on what the browser needs", () => {
    const onChange = vi.fn();
    render(
      <TextField id="mail" label="Sign-in email" type="email" autoComplete="email" onChange={onChange} />,
    );
    const input = screen.getByRole("textbox", { name: "Sign-in email" });
    expect(input).toHaveAttribute("id", "mail");
    expect(input).toHaveAttribute("type", "email");
    expect(input).toHaveAttribute("autocomplete", "email");
    fireEvent.change(input, { target: { value: "alex@example.com" } });
    expect(onChange).toHaveBeenCalledOnce();
  });
});

describe("Choice", () => {
  const options = [
    { value: "female", label: "Female" },
    { value: "male", label: "Male" },
  ] as const;

  it("is a named group of radios with every choice in view, and starts at the first", () => {
    render(<Choice label="Sex" hint="For reference ranges." options={options} />);
    expect(screen.getByRole("group", { name: "Sex" })).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.getByRole("radio", { name: "Female" })).toBeChecked();
    expect(screen.getByText("For reference ranges.")).toBeInTheDocument();
  });

  it("chooses nothing for the person where it is told to wait for them", () => {
    // Arrange
    const onChange = vi.fn();
    const { container } = render(<Choice label="Sex" options={options} unset onChange={onChange} />);
    for (const r of screen.getAllByRole("radio")) expect(r).not.toBeChecked();
    // There is no mark on any choice either.
    expect(container.querySelector("i")).toBeNull();

    // Act
    fireEvent.click(screen.getByRole("radio", { name: "Male" }));

    // Assert
    expect(screen.getByRole("radio", { name: "Male" })).toBeChecked();
    expect(onChange).toHaveBeenCalledExactlyOnceWith("male");
    expect(container.querySelector("i")).not.toBeNull();
  });

  it("follows the page's value where the page holds it", () => {
    const { rerender } = render(<Choice label="Sex" options={options} value="male" />);
    fireEvent.click(screen.getByRole("radio", { name: "Female" }));
    expect(screen.getByRole("radio", { name: "Male" })).toBeChecked();
    rerender(<Choice label="Sex" options={options} value="female" />);
    expect(screen.getByRole("radio", { name: "Female" })).toBeChecked();
  });

  it("starts at the value it is given, and goes with its form under its name", () => {
    const { container } = render(
      <form>
        <Choice label="Sex" name="sex" options={options} defaultValue="male" />
      </form>,
    );
    expect(new FormData(container.querySelector("form") as HTMLFormElement).get("sex")).toBe("male");
  });

  it("keeps two choices without a name apart, and hides a label that the row already says", () => {
    render(
      <>
        <Choice label="Monday" options={options} quiet />
        <Choice label="Tuesday" options={options} />
      </>,
    );
    const names = new Set(screen.getAllByRole("radio").map((r) => (r as HTMLInputElement).name));
    expect(names.size).toBe(2);
    expect(screen.getByText("Monday")).toHaveClass("visually-hidden");
    expect(screen.getByRole("group", { name: "Monday" })).toBeInTheDocument();
    expect(screen.getByText("Tuesday")).not.toHaveClass("visually-hidden");
  });
});

describe("Switch", () => {
  it("says whether it is on, and gives the other state to the page", () => {
    const onChange = vi.fn();
    const { rerender } = render(<Switch label="Workday" checked={false} onChange={onChange} />);
    const it = screen.getByRole("switch", { name: "Workday" });
    expect(it).toHaveAttribute("aria-checked", "false");
    fireEvent.click(it);
    expect(onChange).toHaveBeenLastCalledWith(true);
    rerender(<Switch label="Workday" checked onChange={onChange} />);
    expect(it).toHaveAttribute("aria-checked", "true");
    fireEvent.click(it);
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it("turns with the space key", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Switch label="Workday" checked={false} onChange={onChange} />);
    await user.tab();
    await user.keyboard(" ");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true);
  });
});

describe("SaveButton", () => {
  const NOW = Date.parse("2026-12-02T09:00:00Z");
  beforeEach(() => void vi.useFakeTimers({ now: NOW }));
  afterEach(() => void vi.useRealTimers());

  const button = () => screen.getByRole("button");
  const save = (over: Partial<Parameters<typeof SaveButton>[0]>) => (
    <SaveButton busy={false} done={0} busyText="Saving" {...over}>
      Save settings
    </SaveButton>
  );

  it("says that it works, then that it is done, and after a moment its own words again", () => {
    // Arrange
    const { rerender } = render(save({}));
    expect(button()).toHaveTextContent("Save settings");
    expect(button()).toBeEnabled();

    // Act and assert: a second tap while it works does nothing.
    rerender(save({ busy: true }));
    expect(button()).toHaveTextContent("Saving");
    expect(button()).toBeDisabled();

    rerender(save({ done: Date.now() }));
    expect(button()).toHaveTextContent("Saved");
    expect(button()).toBeEnabled();
    act(() => void vi.advanceTimersByTime(1700));
    expect(button()).toHaveTextContent("Saved");
    act(() => void vi.advanceTimersByTime(200));
    expect(button()).toHaveTextContent("Save settings");
  });

  it("says it again after a second save", () => {
    const { rerender } = render(save({ done: NOW }));
    act(() => void vi.advanceTimersByTime(1000));
    rerender(save({ busy: true, done: NOW }));
    expect(button()).toHaveTextContent("Saving");
    act(() => void vi.advanceTimersByTime(500));
    rerender(save({ done: Date.now() }));
    // The moment starts again with the second save.
    act(() => void vi.advanceTimersByTime(1500));
    expect(button()).toHaveTextContent("Saved");
    act(() => void vi.advanceTimersByTime(400));
    expect(button()).toHaveTextContent("Save settings");
  });

  it("does not say that it saved when the page opens long after a save", () => {
    render(save({ done: NOW - 60_000 }));
    expect(button()).toHaveTextContent("Save settings");
  });

  it("has words of its own for what it did, and waits while there is nothing to save", () => {
    const { rerender } = render(save({ done: NOW, doneText: "Synced" }));
    expect(button()).toHaveTextContent("Synced");
    rerender(save({ disabled: true }));
    expect(button()).toBeDisabled();
  });

  it("sends its form, or does what it is given when it stands alone", () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const onClick = vi.fn();
    const { unmount } = render(<form onSubmit={onSubmit}>{save({})}</form>);
    fireEvent.click(button());
    expect(onSubmit).toHaveBeenCalledOnce();
    unmount();
    render(<form onSubmit={onSubmit}>{save({ type: "button", onClick })}</form>);
    fireEvent.click(button());
    expect(onClick).toHaveBeenCalledOnce();
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("tells a screen reader about each change of its words", () => {
    render(save({}));
    expect(button()).toHaveAttribute("aria-live", "polite");
  });
});
