"use client";

import { useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useTranslations } from "next-intl";
import {
  ArrowDown,
  ArrowUp,
  GripVertical,
  Plus,
  Trash2,
  Video,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { SectionDto, LessonDto } from "@/modules/catalog";
import { LessonVideo } from "./lesson-video";
import { QuizEditor } from "./quiz-editor";

export interface OutlineHandlers {
  addSection: (title: string) => Promise<void>;
  renameSection: (id: string, title: string) => Promise<void>;
  deleteSection: (id: string) => Promise<void>;
  addLesson: (sectionId: string, title: string) => Promise<void>;
  renameLesson: (id: string, title: string) => Promise<void>;
  deleteLesson: (id: string) => Promise<void>;
  removeVideo: (lessonId: string) => Promise<void>;
  /** Re-reads the course from the server (after an upload or when processing finishes). */
  refresh: () => Promise<void>;
  /** The complete new order; the builder persists it. */
  reorder: (sections: { id: string; lessonIds: string[] }[]) => Promise<void>;
}

type Layout = { id: string; lessonIds: string[] }[];

function layoutOf(sections: SectionDto[]): Layout {
  return sections.map((s) => ({
    id: s.id,
    lessonIds: s.lessons.map((l) => l.id),
  }));
}

/** Inline-editable title: saved when focus leaves, only if it changed. */
function InlineTitle({
  value,
  label,
  disabled,
  onSave,
  className,
}: {
  value: string;
  label: string;
  disabled: boolean;
  onSave: (title: string) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  return (
    <Input
      aria-label={label}
      value={draft}
      maxLength={200}
      disabled={disabled}
      className={className}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const next = draft.trim();
        if (!next) setDraft(value);
        else if (next !== value) onSave(next);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

function LessonRow({
  lesson,
  index,
  count,
  sections,
  sectionId,
  disabled,
  handlers,
  layout,
}: {
  lesson: LessonDto;
  index: number;
  count: number;
  sections: SectionDto[];
  sectionId: string;
  disabled: boolean;
  handlers: OutlineHandlers;
  layout: Layout;
}) {
  const t = useTranslations("editor");
  const sortable = useSortable({
    id: lesson.id,
    data: { type: "lesson" },
    disabled,
  });
  const style = {
    transform: CSS.Transform.toString(sortable.transform),
    transition: sortable.transition,
  };

  function move(delta: number) {
    const next = layout.map((s) => ({ ...s, lessonIds: [...s.lessonIds] }));
    const target = next.find((s) => s.id === sectionId);
    if (!target) return;
    target.lessonIds = arrayMove(target.lessonIds, index, index + delta);
    void handlers.reorder(next);
  }

  function moveToSection(toId: string) {
    const next = layout.map((s) => ({
      ...s,
      lessonIds: s.lessonIds.filter((id) => id !== lesson.id),
    }));
    next.find((s) => s.id === toId)?.lessonIds.push(lesson.id);
    void handlers.reorder(next);
  }

  return (
    <li
      ref={sortable.setNodeRef}
      style={style}
      className="bg-background flex flex-wrap items-center gap-2 rounded-md border px-2 py-1.5"
    >
      <button
        type="button"
        aria-label={t("dragLesson", { title: lesson.title })}
        className="text-muted-foreground cursor-grab disabled:cursor-not-allowed"
        disabled={disabled}
        {...sortable.attributes}
        {...sortable.listeners}
      >
        <GripVertical className="size-4" aria-hidden />
      </button>
      <Video className="text-muted-foreground size-4" aria-hidden />
      <InlineTitle
        value={lesson.title}
        label={t("lessonTitleLabel")}
        disabled={disabled}
        className="h-8 min-w-40 flex-1"
        onSave={(t) => void handlers.renameLesson(lesson.id, t)}
      />
      <LessonVideo
        lessonId={lesson.id}
        lessonTitle={lesson.title}
        video={lesson.video}
        disabled={disabled}
        onChanged={handlers.refresh}
        onRemove={() => handlers.removeVideo(lesson.id)}
      />
      {!disabled && (
        <>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t("lessonUp", { title: lesson.title })}
            disabled={index === 0}
            onClick={() => move(-1)}
          >
            <ArrowUp aria-hidden />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t("lessonDown", { title: lesson.title })}
            disabled={index === count - 1}
            onClick={() => move(1)}
          >
            <ArrowDown aria-hidden />
          </Button>
          {sections.length > 1 && (
            <Select value={sectionId} onValueChange={moveToSection}>
              <SelectTrigger
                className="h-8 w-36"
                aria-label={t("lessonSection", { title: lesson.title })}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sections.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t("lessonDelete", { title: lesson.title })}
            onClick={() => void handlers.deleteLesson(lesson.id)}
          >
            <Trash2 aria-hidden />
          </Button>
        </>
      )}
    </li>
  );
}

function SectionCard({
  section,
  index,
  sections,
  disabled,
  handlers,
  layout,
  courseId,
  canTuneAttempts,
}: {
  section: SectionDto;
  index: number;
  sections: SectionDto[];
  disabled: boolean;
  handlers: OutlineHandlers;
  layout: Layout;
  courseId: string;
  canTuneAttempts: boolean;
}) {
  const t = useTranslations("editor");
  const sortable = useSortable({
    id: section.id,
    data: { type: "section" },
    disabled,
  });
  const [newLesson, setNewLesson] = useState("");
  const style = {
    transform: CSS.Transform.toString(sortable.transform),
    transition: sortable.transition,
  };

  function move(delta: number) {
    void handlers.reorder(
      arrayMove(
        layout.map((s) => ({ ...s, lessonIds: [...s.lessonIds] })),
        index,
        index + delta,
      ),
    );
  }

  return (
    <section
      ref={sortable.setNodeRef}
      style={style}
      aria-label={t("sectionAria", { title: section.title })}
      className="bg-muted/30 space-y-2 rounded-lg border p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-label={t("dragSection", { title: section.title })}
          className="text-muted-foreground cursor-grab disabled:cursor-not-allowed"
          disabled={disabled}
          {...sortable.attributes}
          {...sortable.listeners}
        >
          <GripVertical className="size-4" aria-hidden />
        </button>
        <span className="text-muted-foreground text-sm font-medium">
          {t("sectionNumber", { n: index + 1 })}
        </span>
        <InlineTitle
          value={section.title}
          label={t("sectionTitleLabel")}
          disabled={disabled}
          className="h-8 min-w-48 flex-1 font-medium"
          onSave={(t) => void handlers.renameSection(section.id, t)}
        />
        {!disabled && (
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t("sectionUp", { title: section.title })}
              disabled={index === 0}
              onClick={() => move(-1)}
            >
              <ArrowUp aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t("sectionDown", { title: section.title })}
              disabled={index === sections.length - 1}
              onClick={() => move(1)}
            >
              <ArrowDown aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t("sectionDelete", { title: section.title })}
              onClick={() => void handlers.deleteSection(section.id)}
            >
              <Trash2 aria-hidden />
            </Button>
          </>
        )}
      </div>

      <SortableContext
        items={section.lessons.map((l) => l.id)}
        strategy={verticalListSortingStrategy}
      >
        <ul className="space-y-1.5">
          {section.lessons.map((lesson, i) => (
            <LessonRow
              key={lesson.id}
              lesson={lesson}
              index={i}
              count={section.lessons.length}
              sections={sections}
              sectionId={section.id}
              disabled={disabled}
              handlers={handlers}
              layout={layout}
            />
          ))}
        </ul>
      </SortableContext>
      {section.lessons.length === 0 && (
        <p className="text-muted-foreground text-xs">{t("noLessons")}</p>
      )}

      <div>
        <QuizEditor
          courseId={courseId}
          sectionId={section.id}
          sectionTitle={section.title}
          quiz={section.quiz}
          disabled={disabled}
          canTuneAttempts={canTuneAttempts}
          onSaved={handlers.refresh}
        />
      </div>

      {!disabled && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const title = newLesson.trim();
            if (!title) return;
            setNewLesson("");
            void handlers.addLesson(section.id, title);
          }}
        >
          <Input
            aria-label={t("newLessonLabel", { title: section.title })}
            placeholder={t("newLessonPlaceholder")}
            value={newLesson}
            maxLength={200}
            className="h-8"
            onChange={(e) => setNewLesson(e.target.value)}
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={!newLesson.trim()}
          >
            <Plus aria-hidden /> {t("addLesson")}
          </Button>
        </form>
      )}
    </section>
  );
}

export function OutlineEditor({
  sections,
  disabled,
  handlers,
  courseId,
  canTuneAttempts,
}: {
  sections: SectionDto[];
  disabled: boolean;
  handlers: OutlineHandlers;
  courseId: string;
  canTuneAttempts: boolean;
}) {
  const t = useTranslations("editor");
  const [newSection, setNewSection] = useState("");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const layout = layoutOf(sections);

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const type = active.data.current?.type;

    if (type === "section") {
      const from = layout.findIndex((s) => s.id === active.id);
      const to = layout.findIndex((s) => s.id === over.id);
      if (from < 0 || to < 0) return;
      void handlers.reorder(arrayMove(layout, from, to));
      return;
    }

    // A lesson: dropped on another lesson (same or another section).
    const sourceIdx = layout.findIndex((s) =>
      s.lessonIds.includes(String(active.id)),
    );
    const targetIdx = layout.findIndex((s) =>
      s.lessonIds.includes(String(over.id)),
    );
    if (sourceIdx < 0 || targetIdx < 0) return;
    const next = layout.map((s) => ({ ...s, lessonIds: [...s.lessonIds] }));
    const source = next[sourceIdx];
    const target = next[targetIdx];
    const from = source.lessonIds.indexOf(String(active.id));
    const to = target.lessonIds.indexOf(String(over.id));
    if (sourceIdx === targetIdx) {
      source.lessonIds = arrayMove(source.lessonIds, from, to);
    } else {
      source.lessonIds.splice(from, 1);
      target.lessonIds.splice(to, 0, String(active.id));
    }
    void handlers.reorder(next);
  }

  return (
    <div className="space-y-3">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
      >
        <SortableContext
          items={sections.map((s) => s.id)}
          strategy={verticalListSortingStrategy}
        >
          <div className="space-y-3">
            {sections.map((s, i) => (
              <SectionCard
                key={s.id}
                section={s}
                index={i}
                sections={sections}
                disabled={disabled}
                handlers={handlers}
                layout={layout}
                courseId={courseId}
                canTuneAttempts={canTuneAttempts}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>

      {sections.length === 0 && (
        <p className="text-muted-foreground text-sm">{t("noSections")}</p>
      )}

      {!disabled && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const title = newSection.trim();
            if (!title) return;
            setNewSection("");
            void handlers.addSection(title);
          }}
        >
          <Input
            aria-label={t("newSectionTitle")}
            placeholder={t("newSectionTitle")}
            value={newSection}
            maxLength={200}
            onChange={(e) => setNewSection(e.target.value)}
          />
          <Button type="submit" disabled={!newSection.trim()}>
            <Plus aria-hidden /> {t("addSection")}
          </Button>
        </form>
      )}
    </div>
  );
}
