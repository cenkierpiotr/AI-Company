// Porty modulu PMO. Adapter docelowy (kb) dostarcza integrator; tu kontrakt i fake.

export interface LessonDraft {
  lessonId: string;
  projectId: string;
  title: string;
  body: string;
}

/** Publikacja zatwierdzonej lekcji do kb. Idempotentna po lessonId: ten sam wpis zwraca ten sam kbRef. */
export interface KbPort {
  publishLesson(l: LessonDraft): Promise<{ kbRef: string }>;
}

export class FakeKb implements KbPort {
  readonly published = new Map<string, LessonDraft & { kbRef: string }>();
  private n = 0;
  async publishLesson(l: LessonDraft): Promise<{ kbRef: string }> {
    const ex = this.published.get(l.lessonId);
    if (ex) return { kbRef: ex.kbRef };
    this.n += 1;
    const kbRef = `00000000-0000-4000-8000-${String(900000 + this.n).padStart(12, '0')}`;
    this.published.set(l.lessonId, { ...l, kbRef });
    return { kbRef };
  }
}
