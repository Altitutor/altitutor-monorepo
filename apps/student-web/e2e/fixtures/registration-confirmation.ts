import type { RegistrationFormValues } from "../../src/features/auth/validations";

const student = {
  first_name: "Jo",
  last_name: "Lee",
  email: "jo@example.test",
  phone: "+61401020304",
  curriculum: "SACE" as const,
  year_level: 12,
  subject_ids: ["10000000-0000-4000-8000-000000000001"],
};

const parent = {
  first_name: "Alex",
  last_name: "Lee",
  email: "alex@example.test",
  phone: "+61401020305",
};

export const confirmationAvailability = {
  monday: true,
  tuesday: true,
  wednesday: true,
  thursday: true,
  friday: true,
  saturday_am: true,
  saturday_pm: true,
  sunday_am: true,
  sunday_pm: true,
};

const demo = { student, parents: [parent], availability: { ...confirmationAvailability, friday: false } };
export const registrationConfirmationFixtures = {
  demo,
  worst: {
    student: {
      ...student,
      first_name: "Aleksandra Đặng Thị Ngọc Hân",
      last_name: "Wiśniewska-Kowalczyk",
      email: "bartholomew.fitzgerald@northwind-industries-holdings.example.com",
      school: "International College of Science, Technology and the Performing Arts",
      subject_ids: Array.from({ length: 36 }, (_, index) => `10000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`),
    },
    login_email: "first.last+billing-notifications@enrolment.northwind-industries-holdings.example.com",
    parents: [
      { ...parent, first_name: "نور الهدى", last_name: "عبد الرحمن", email: "accessibility.coordinator@northwind-international-school.example.org" },
      { first_name: "王", last_name: "", email: "a@b.co", phone: "" },
      { first_name: "👩🏽‍💻 Priya", last_name: "Seán O’Brien", email: "", phone: "+61401020305" },
    ],
    availability: confirmationAvailability,
  },
  empty: {
    student: { ...student, email: "", phone: "", school: "", curriculum: undefined, year_level: undefined, subject_ids: [] },
    parents: [{ first_name: "", last_name: "", email: "", phone: "" }],
    availability: {},
  },
  one: {
    student: { ...student, first_name: "J", last_name: "", email: "a@b.co", year_level: 0 },
    parents: [{ ...parent, first_name: "王", last_name: "" }],
    availability: { sunday_pm: true },
  },
} satisfies Record<string, {
  student: RegistrationFormValues["student"];
  parents: RegistrationFormValues["parents"];
  availability: Partial<RegistrationFormValues["availability"]>;
  login_email?: string;
}>;
