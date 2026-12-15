"use client";

import { useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { usePreviewVisibility } from "@/features/product-landing/ucat/preview-activity";
import {
  PRODUCT_DEMO_DESIGN_HEIGHT,
  PRODUCT_DEMO_DESIGN_WIDTH,
  ScaleToFitFrame,
} from "@/features/product-landing/ucat/scale-to-fit-frame";
import { UcatSyllogismSimulatorPreview } from "@/features/product-landing/ucat/ucat-syllogism-simulator-preview";
import {
  STUDENT_CANVAS_HEIGHT,
  STUDENT_CANVAS_WIDTH,
  StudentPortalCanvas,
} from "./student-portal-preview";
import styles from "./course-walkthrough.module.css";

const demos = {
  student: {
    title: "Student Online walkthrough",
    description: "Browse a subject, open a topic, and read its study notes.",
    width: STUDENT_CANVAS_WIDTH,
    height: STUDENT_CANVAS_HEIGHT,
  },
  ucat: {
    title: "UCAT simulator walkthrough",
    description: "See how timed Decision Making practice works.",
    width: PRODUCT_DEMO_DESIGN_WIDTH,
    height: PRODUCT_DEMO_DESIGN_HEIGHT,
  },
};

export function CourseWalkthrough({
  product,
}: {
  product: keyof typeof demos;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const active = usePreviewVisibility(ref);
  const reduceMotion = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const demo = demos[product];
  const isPaused = paused || !active || Boolean(reduceMotion);

  return (
    <figure className={styles.figure} data-product={product}>
      <div ref={ref} className={styles.stage}>
        <div className={styles.screen} data-walkthrough-screen={product} inert aria-hidden="true">
          <ScaleToFitFrame designWidth={demo.width} designHeight={demo.height} hideUntilMeasured>
            {product === "student" ? (
              <StudentPortalCanvas paused={isPaused} />
            ) : (
              <UcatSyllogismSimulatorPreview paused={isPaused} />
            )}
          </ScaleToFitFrame>
        </div>
      </div>
      <figcaption className={styles.caption}>
        <div>
          <strong>{demo.title}</strong>
          <p>{demo.description}</p>
        </div>
        <button
          type="button"
          className={styles.toggle}
          aria-label={`${paused ? "Play" : "Pause"} ${demo.title}`}
          onClick={() => setPaused((current) => !current)}
        >
          {paused ? <Play size={18} aria-hidden="true" /> : <Pause size={18} aria-hidden="true" />}
        </button>
      </figcaption>
    </figure>
  );
}
