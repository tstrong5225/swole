import { Suspense } from "react";
import { ExerciseDetail } from "@/components/ExerciseDetail";

export default function Page() {
  return (
    <Suspense>
      <ExerciseDetail />
    </Suspense>
  );
}
