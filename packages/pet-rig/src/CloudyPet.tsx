import { memo, useId, useRef } from "react";
import { PetScene, frameOf, petLabel, type SceneProps } from "./PetScene";
import type { PetAction } from "./types";

export interface CloudyPetProps extends Omit<SceneProps, "uid" | "prev"> {
  size?: number;
  className?: string;
  title?: string;
  /** Tight framing around the body, for avatars and icons. */
  portrait?: boolean;
}

/** One frame of a pet as SVG: portraits, icons and previews. Moving pets use LivePet. */
export const CloudyPet = memo(function CloudyPet({ size = 192, className, title, portrait = false, ...scene }: CloudyPetProps) {
  const uid = useId().replace(/:/g, "");
  const prev = useActionHistory(scene.pose.action);
  return (
    <svg
      viewBox={frameOf(scene, portrait).join(" ")}
      width={size}
      height={portrait ? size : (size * 46) / 52}
      className={className}
      role="img"
      aria-label={petLabel(scene, scene.pose, title)}
      style={{ overflow: "visible" }}
    >
      {PetScene({ ...scene, uid, prev })}
    </svg>
  );
});

function useActionHistory(action: PetAction): PetAction | null {
  const ref = useRef<{ now: PetAction; prev: PetAction | null }>({ now: action, prev: null });
  if (ref.current.now !== action) ref.current = { now: action, prev: ref.current.now };
  return ref.current.prev;
}
