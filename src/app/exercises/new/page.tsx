import { Suspense } from "react";
import { ExerciseForm } from "@/components/ExerciseForm";

export default function Page() {
  return (
    <Suspense>
      <ExerciseForm />
    </Suspense>
  );
}
