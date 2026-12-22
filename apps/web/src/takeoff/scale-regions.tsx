import { Button } from "@groundwork/ui";
import { useState } from "react";

export type ScaleRegionView = {
  id: string;
  name: string;
  min_x: string;
  min_y: string;
  max_x: string;
  max_y: string;
  priority: number;
  scale_state: "unset" | "suggested" | "confirmed";
  scale_units_per_pt: string | null;
  nts: boolean;
};

const PRESETS = [
  { id: "1in=10ft", label: "1 in = 10 ft" },
  { id: "1in=20ft", label: "1 in = 20 ft" },
  { id: "1in=40ft", label: "1 in = 40 ft" },
] as const;

export function ScaleRegionList({
  regions,
  onRename,
  onDelete,
  onPreset,
  onCalibrate,
}: {
  regions: readonly ScaleRegionView[];
  onRename: (id: string, name: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onPreset: (id: string, preset: string, confirmed: boolean) => Promise<void>;
  onCalibrate: (id: string) => void;
}) {
  return (
    <ul aria-label="Scale regions" className="flex flex-col gap-2 text-sm">
      {regions.map((region) => (
        <ScaleRegionRow
          key={region.id}
          region={region}
          onRename={onRename}
          onDelete={onDelete}
          onPreset={onPreset}
          onCalibrate={onCalibrate}
        />
      ))}
    </ul>
  );
}

function ScaleRegionRow({
  region,
  onRename,
  onDelete,
  onPreset,
  onCalibrate,
}: {
  region: ScaleRegionView;
  onRename: (id: string, name: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onPreset: (id: string, preset: string, confirmed: boolean) => Promise<void>;
  onCalibrate: (id: string) => void;
}) {
  const [name, setName] = useState(region.name);
  return (
    <li className="flex flex-col gap-2 rounded-md border border-line p-2">
      <label className="flex flex-col gap-1 font-semibold">
        Name
        <input
          className="min-h-11 rounded-md border border-line px-2 font-normal"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={() => void onRename(region.id, name)}>
          Rename
        </Button>
        <Button type="button" variant="secondary" onClick={() => onCalibrate(region.id)}>
          Calibrate
        </Button>
        <Button type="button" variant="secondary" onClick={() => void onDelete(region.id)}>
          Delete
        </Button>
        {PRESETS.map((preset) => (
          <Button
            key={preset.id}
            type="button"
            variant="secondary"
            onClick={() => void onPreset(region.id, preset.id, region.scale_state === "confirmed")}
          >
            {preset.label}
          </Button>
        ))}
      </div>
      <p>
        {region.name}
        {region.scale_state === "confirmed" && region.scale_units_per_pt
          ? " · scale confirmed"
          : " · scale not confirmed"}
      </p>
    </li>
  );
}
