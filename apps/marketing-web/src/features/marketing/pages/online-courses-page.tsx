import Link from "next/link";
import { PRODUCT_LINKS } from "@/lib/site";
import { CourseWalkthrough } from "../components/course-walkthrough";
import { Button, Eyebrow } from "../components/primitives";
import styles from "../marketing.module.css";
import online from "./online-study.module.css";

export function OnlineCoursesPage() {
  return (
    <>
      <section className={`${styles.container} ${styles.hero} ${styles.editorialHero} ${online.intro}`}>
        <Eyebrow>Online courses</Eyebrow>
        <h1>Study on your terms.</h1>
        <p className={styles.lede}>
          Find SACE and IB resources for school, or build a plan for your UCAT.
        </p>
      </section>
      <div className={`${styles.container} ${online.offerings}`}>
        <section id="school-resources" className={online.offering}>
          <div>
            <Eyebrow>SACE &amp; IB</Eyebrow>
            <h2>Altitutor Student Online</h2>
            <p>
              Find your subject and work through study notes, practice questions
              and other resources available to you between sessions.
            </p>
          </div>
          <CourseWalkthrough product="student" />
          <div className={styles.actions}>
            <Button href="/online-courses/sace-ib-resources/">Explore SACE &amp; IB resources</Button>
            <Link className={online.secondaryLink} href={PRODUCT_LINKS.studentLogin}>Student sign in</Link>
          </div>
        </section>
        <section id="online-ucat" className={online.offering}>
          <div>
            <Eyebrow>UCAT preparation</Eyebrow>
            <h2>Altitutor UCAT</h2>
            <p>
              Build a plan around your test date. Learn the question types,
              practise under time pressure and review your progress.
            </p>
          </div>
          <CourseWalkthrough product="ucat" />
          <div className={styles.actions}>
            <Button href="/ucat/">Explore Altitutor UCAT</Button>
            <Link className={online.secondaryLink} href={PRODUCT_LINKS.ucatSignup}>Start free</Link>
          </div>
        </section>
      </div>
      <div className={`${styles.container} ${online.nextStep}`}>
        <Link className={online.secondaryLink} href="/classes/">Explore in-person tutoring in Adelaide</Link>
      </div>
    </>
  );
}
