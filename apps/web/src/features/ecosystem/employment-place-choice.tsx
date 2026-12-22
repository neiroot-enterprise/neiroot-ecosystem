import { RadioGroup, RadioGroupItem } from "@/shared/ui/radio-group";
import type { Workplace } from "./workplace-role";

export function EmploymentPlaceChoice({ places, period, disabled, detail, isDisabled, onSelect }: {
  places: Workplace[];
  period: string;
  disabled: boolean;
  detail?: (place: Workplace) => React.ReactNode;
  isDisabled?: (place: Workplace) => boolean;
  onSelect: (period: string) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 font-medium">Выберите предприятие</legend>
      <RadioGroup aria-label="Предприятие" value={period} disabled={disabled}
        onValueChange={value => onSelect(String(value))}>
        {places.map(place => <label key={place.period!.id}
          className="has-disabled:cursor-default has-disabled:opacity-60 flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 hover:bg-accent has-[[data-checked]]:border-primary has-[[data-checked]]:bg-accent">
          <RadioGroupItem disabled={disabled || isDisabled?.(place)} value={place.period!.id} />
          <span className="min-w-0 wrap-anywhere">{place.name}{detail?.(place)}</span>
        </label>)}
      </RadioGroup>
      {!places.length && <p className="text-muted-foreground">Нет доступных предприятий.</p>}
    </fieldset>
  );
}
