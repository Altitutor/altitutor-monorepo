import Link from "next/link";
import { ArrowDown, ArrowRight, BookOpen, Target } from "lucide-react";
import { PRODUCT_LINKS } from "@/lib/site";
import { ScaleToFitFrame } from "@/features/product-landing/ucat/scale-to-fit-frame";
import { UcatStudyPlanPreview } from "@/features/product-landing/ucat/ucat-study-plan-preview";
import { Button, Eyebrow } from "../components/primitives";
import { StudentPortalPreview } from "../components/student-portal-preview";
import { OnlineCoursesPrototypeSwitcher } from "./online-courses-prototype-switcher";
import styles from "../marketing.module.css";
import demo from "./online-courses-prototype.module.css";

// Throwaway on-page comparison for DEV-629. Keep out of the production build.
const offerings = {
  school: {
    id: "school-resources",
    label: "SACE & IB",
    title: "Altitutor Student Online",
    body: "Open subject resources, find a topic, and work through notes and practice materials between sessions.",
    href: "/online-courses/sace-ib-resources/",
    action: "Explore SACE & IB resources",
    alternate: { href: PRODUCT_LINKS.studentLogin, label: "Student sign in" },
  },
  ucat: {
    id: "online-ucat",
    label: "UCAT preparation",
    title: "Altitutor UCAT",
    body: "Build a plan around your test date. Learn the question types, practise under time pressure, and review your progress.",
    href: "/ucat/",
    action: "Explore Altitutor UCAT",
    alternate: { href: PRODUCT_LINKS.ucatSignup, label: "Start free" },
  },
} as const;

function PortalVisual() {
  return <div className={demo.portal}><StudentPortalPreview /></div>;
}

function UcatVisual() {
  return (
    <div className={demo.ucat} aria-hidden="true">
      <ScaleToFitFrame designWidth={1120} designHeight={700}>
        <UcatStudyPlanPreview />
      </ScaleToFitFrame>
    </div>
  );
}

function OfferingText({ kind }: { kind: keyof typeof offerings }) {
  const offering = offerings[kind];
  return (
    <div className={demo.offeringText}>
      <Eyebrow>{offering.label}</Eyebrow>
      <h2>{offering.title}</h2>
      <p>{offering.body}</p>
      <div className={styles.actions}>
        <Button href={offering.href}>{offering.action}</Button>
        <a className={demo.textLink} href={offering.alternate.href}>{offering.alternate.label} <ArrowRight size={15} /></a>
      </div>
    </div>
  );
}

function BalancedOverview() {
  return (
    <>
      <section className={demo.intro}>
        <Eyebrow>Online courses</Eyebrow>
        <h1>Study on your terms.</h1>
        <p>Find SACE and IB resources for school, or make a plan for your UCAT.</p>
      </section>
      <div className={demo.comparison}>
        <article id="school-resources"><PortalVisual /><OfferingText kind="school" /></article>
        <article id="online-ucat"><UcatVisual /><OfferingText kind="ucat" /></article>
      </div>
    </>
  );
}

function PortalFirst() {
  return (
    <>
      <section className={demo.feature} id="school-resources">
        <div>
          <Eyebrow>Online courses · SACE & IB</Eyebrow>
          <h1>Your schoolwork, one topic at a time.</h1>
          <p>See how to find a subject, open a topic and use the materials in Altitutor Student Online.</p>
          <div className={styles.actions}>
            <Button href={offerings.school.href}>{offerings.school.action}</Button>
            <a className={demo.textLink} href={PRODUCT_LINKS.studentLogin}>Student sign in <ArrowRight size={15} /></a>
          </div>
        </div>
        <PortalVisual />
      </section>
      <article id="online-ucat" className={demo.chapter}>
        <OfferingText kind="ucat" />
        <UcatVisual />
      </article>
    </>
  );
}

function ChooseByGoal() {
  return (
    <>
      <section className={demo.intro}>
        <Eyebrow>Online courses</Eyebrow>
        <h1>What are you studying for?</h1>
        <nav className={demo.choices} aria-label="Choose a study goal">
          <a href="#school-resources"><BookOpen /><span>SACE & IB<small>Explore school-subject resources</small></span><ArrowDown size={16} /></a>
          <a href="#online-ucat"><Target /><span>UCAT<small>Plan your medicine-entry preparation</small></span><ArrowDown size={16} /></a>
        </nav>
      </section>
      <article id="school-resources" className={demo.chapter}><OfferingText kind="school" /><PortalVisual /></article>
      <article id="online-ucat" className={demo.chapter}><OfferingText kind="ucat" /><UcatVisual /></article>
    </>
  );
}

export function OnlineCoursesPrototype({ variant }: { variant: "overview" | "portal" | "goals" }) {
  return (
    <div className={demo.prototype}>
      {variant === "overview" ? <BalancedOverview /> : variant === "portal" ? <PortalFirst /> : <ChooseByGoal />}
      <div className={demo.footer}><Link className={demo.textLink} href="/classes/">Explore in-person tutoring in Adelaide <ArrowRight size={15} /></Link></div>
      <OnlineCoursesPrototypeSwitcher current={variant} />
    </div>
  );
}
