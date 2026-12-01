"use client";

import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Hammer,
  Lightbulb,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui";
import { trpc } from "@/providers/trpc-provider";

type Status = "planned" | "in-progress" | "completed";
type Category = "Feature" | "Improvement" | "Bug Fix" | null;

interface RoadmapItem {
  id: string;
  title: string;
  description: string | null;
  status: string;
  category: string | null;
  priority: number;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface FormData {
  title: string;
  description: string;
  status: Status;
  category: Category;
}

const statusOptions: {
  value: Status;
  labelKey: "status.planned" | "status.inProgress" | "status.completed";
  icon: React.ElementType;
}[] = [
  { value: "planned", labelKey: "status.planned", icon: Lightbulb },
  { value: "in-progress", labelKey: "status.inProgress", icon: Hammer },
  { value: "completed", labelKey: "status.completed", icon: CheckCircle2 },
];

// Category values are stored data and the public roadmap's column names.
const categoryOptions: { value: Category; label: string | null }[] = [
  { value: null, label: null },
  { value: "Feature", label: "Feature" },
  { value: "Improvement", label: "Improvement" },
  { value: "Bug Fix", label: "Bug Fix" },
];

const statusColors: Record<Status, string> = {
  planned: "bg-amber-100 text-amber-700",
  "in-progress": "bg-blue-100 text-blue-700",
  completed: "bg-green-100 text-green-700",
};

function RoadmapForm({
  initialData,
  onSubmit,
  onCancel,
  isLoading,
}: {
  initialData?: FormData;
  onSubmit: (data: FormData) => void;
  onCancel: () => void;
  isLoading: boolean;
}) {
  const t = useTranslations("adminRoadmap");
  const [formData, setFormData] = useState<FormData>(
    initialData || {
      title: "",
      description: "",
      status: "planned",
      category: "Feature",
    },
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim()) {
      toast.error(t("form.titleRequired"));
      return;
    }
    onSubmit(formData);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label
          htmlFor="rm-title"
          className="mb-1 block text-sm font-medium text-gray-700"
        >
          {t("form.title")}
        </label>
        <input
          id="rm-title"
          type="text"
          value={formData.title}
          onChange={(e) => setFormData({ ...formData, title: e.target.value })}
          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          placeholder={t("form.titlePlaceholder")}
        />
      </div>

      <div>
        <label
          htmlFor="rm-desc"
          className="mb-1 block text-sm font-medium text-gray-700"
        >
          {t("form.description")}
        </label>
        <textarea
          id="rm-desc"
          value={formData.description}
          onChange={(e) =>
            setFormData({ ...formData, description: e.target.value })
          }
          rows={3}
          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          placeholder={t("form.descriptionPlaceholder")}
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label
            htmlFor="rm-status"
            className="mb-1 block text-sm font-medium text-gray-700"
          >
            {t("form.status")}
          </label>
          <select
            id="rm-status"
            value={formData.status}
            onChange={(e) =>
              setFormData({ ...formData, status: e.target.value as Status })
            }
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          >
            {statusOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.labelKey)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="rm-category"
            className="mb-1 block text-sm font-medium text-gray-700"
          >
            {t("form.category")}
          </label>
          <select
            id="rm-category"
            value={formData.category || ""}
            onChange={(e) =>
              setFormData({
                ...formData,
                category: (e.target.value || null) as Category,
              })
            }
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          >
            {categoryOptions.map((option) => (
              <option key={option.value || "none"} value={option.value || ""}>
                {option.label ?? t("noCategory")}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
        >
          <X className="h-4 w-4" />
          {t("form.cancel")}
        </button>
        <button
          type="submit"
          disabled={isLoading}
          className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700 disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {isLoading ? t("form.saving") : t("form.save")}
        </button>
      </div>
    </form>
  );
}

function RoadmapItemRow({
  item,
  onEdit,
  onDelete,
  onMoveUp,
  onMoveDown,
  isFirst,
  isLast,
}: {
  item: RoadmapItem;
  onEdit: () => void;
  onDelete: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  isFirst: boolean;
  isLast: boolean;
}) {
  const t = useTranslations("adminRoadmap");
  return (
    <div className="flex items-center gap-4 rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex flex-col gap-1">
        <button
          type="button"
          onClick={onMoveUp}
          disabled={isFirst}
          className="p-1 text-gray-400 hover:text-gray-600 disabled:cursor-not-allowed disabled:opacity-30"
          title={t("row.moveUp")}
        >
          <ChevronUp className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onMoveDown}
          disabled={isLast}
          className="p-1 text-gray-400 hover:text-gray-600 disabled:cursor-not-allowed disabled:opacity-30"
          title={t("row.moveDown")}
        >
          <ChevronDown className="h-4 w-4" />
        </button>
      </div>

      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center gap-2">
          <h4 className="truncate font-medium text-gray-900">{item.title}</h4>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
              statusColors[item.status as Status] ?? "bg-gray-100 text-gray-700"
            }`}
          >
            {(() => {
              const option = statusOptions.find((s) => s.value === item.status);
              return option ? t(option.labelKey) : item.status;
            })()}
          </span>
          {item.category && (
            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">
              {item.category}
            </span>
          )}
        </div>
        {item.description && (
          <p className="truncate text-sm text-gray-500">{item.description}</p>
        )}
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onEdit}
          className="p-2 text-gray-400 transition-colors hover:text-brand-600"
          title={t("row.edit")}
        >
          <Pencil className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="p-2 text-gray-400 transition-colors hover:text-red-600"
          title={t("row.delete")}
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

export default function AdminRoadmapPage() {
  const t = useTranslations("adminRoadmap");
  const [isCreating, setIsCreating] = useState(false);
  const [editingItem, setEditingItem] = useState<RoadmapItem | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const { data: items, isLoading } = trpc.roadmap.getAllAdmin.useQuery();

  const createMutation = trpc.roadmap.create.useMutation({
    onSuccess: () => {
      toast.success(t("toast.created"));
      utils.roadmap.invalidate();
      setIsCreating(false);
    },
    onError: (error) =>
      toast.error(t("toast.error", { message: error.message })),
  });

  const updateMutation = trpc.roadmap.update.useMutation({
    onSuccess: () => {
      toast.success(t("toast.updated"));
      utils.roadmap.invalidate();
      setEditingItem(null);
    },
    onError: (error) =>
      toast.error(t("toast.error", { message: error.message })),
  });

  const deleteMutation = trpc.roadmap.delete.useMutation({
    onSuccess: () => {
      toast.success(t("toast.deleted"));
      utils.roadmap.invalidate();
    },
    onError: (error) =>
      toast.error(t("toast.error", { message: error.message })),
  });

  const reorderMutation = trpc.roadmap.reorder.useMutation({
    onSuccess: () => utils.roadmap.invalidate(),
  });

  const handleCreate = (data: FormData) => {
    createMutation.mutate({
      title: data.title,
      description: data.description || undefined,
      status: data.status,
      category: data.category || undefined,
    });
  };

  const handleUpdate = (data: FormData) => {
    if (!editingItem) return;
    updateMutation.mutate({
      id: editingItem.id,
      title: data.title,
      description: data.description || null,
      status: data.status,
      category: data.category,
    });
  };

  const handleReorder = (itemId: string, direction: "up" | "down") => {
    if (!items) return;
    const index = items.findIndex((item) => item.id === itemId);
    if (index === -1) return;
    const newIndex = direction === "up" ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= items.length) return;

    const updatedItems = items.map((item, i) => {
      if (i === index)
        return { id: item.id, priority: items[newIndex].priority };
      if (i === newIndex)
        return { id: item.id, priority: items[index].priority };
      return { id: item.id, priority: item.priority };
    });
    reorderMutation.mutate({ items: updatedItems });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">{t("title")}</h1>
          <p className="mt-1 text-sm text-gray-500">{t("subtitle")}</p>
        </div>
        <div className="flex gap-3">
          <Link
            href="/roadmap"
            target="_blank"
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
          >
            <ExternalLink className="h-4 w-4" />
            {t("viewPublic")}
          </Link>
          <button
            type="button"
            onClick={() => setIsCreating(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700"
          >
            <Plus className="h-4 w-4" />
            {t("addItem")}
          </button>
        </div>
      </div>

      {isCreating && (
        <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
          <h3 className="mb-4 text-lg font-semibold text-gray-900">
            {t("newItem")}
          </h3>
          <RoadmapForm
            onSubmit={handleCreate}
            onCancel={() => setIsCreating(false)}
            isLoading={createMutation.isPending}
          />
        </div>
      )}

      {editingItem && (
        <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
          <h3 className="mb-4 text-lg font-semibold text-gray-900">
            {t("editItem")}
          </h3>
          <RoadmapForm
            initialData={{
              title: editingItem.title,
              description: editingItem.description || "",
              status: editingItem.status as Status,
              category: editingItem.category as Category,
            }}
            onSubmit={handleUpdate}
            onCancel={() => setEditingItem(null)}
            isLoading={updateMutation.isPending}
          />
        </div>
      )}

      <div className="space-y-3">
        {isLoading ? (
          <div className="space-y-3">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-20 animate-pulse rounded-lg bg-gray-100"
              />
            ))}
          </div>
        ) : items?.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-300 bg-white py-12 text-center">
            <Lightbulb className="mx-auto mb-4 h-12 w-12 text-gray-400" />
            <h3 className="mb-2 text-lg font-medium text-gray-900">
              {t("emptyTitle")}
            </h3>
            <p className="mb-4 text-gray-500">{t("emptyBody")}</p>
            <button
              type="button"
              onClick={() => setIsCreating(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700"
            >
              <Plus className="h-4 w-4" />
              {t("createFirst")}
            </button>
          </div>
        ) : (
          items?.map((item, index) => (
            <RoadmapItemRow
              key={item.id}
              item={item}
              onEdit={() => setEditingItem(item)}
              onDelete={() => setDeleteConfirmId(item.id)}
              onMoveUp={() => handleReorder(item.id, "up")}
              onMoveDown={() => handleReorder(item.id, "down")}
              isFirst={index === 0}
              isLast={index === items.length - 1}
            />
          ))
        )}
      </div>

      <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-600">
        <h3 className="mb-2 font-medium text-gray-900">{t("tips.title")}</h3>
        <ul className="space-y-1">
          <li>• {t("tips.reorder")}</li>
          <li>• {t("tips.completed")}</li>
          <li>• {t("tips.category")}</li>
        </ul>
      </div>

      <ConfirmDialog
        isOpen={!!deleteConfirmId}
        onClose={() => setDeleteConfirmId(null)}
        onConfirm={() => {
          if (deleteConfirmId) {
            deleteMutation.mutate({ id: deleteConfirmId });
            setDeleteConfirmId(null);
          }
        }}
        title={t("confirmDelete.title")}
        description={t("confirmDelete.description")}
        confirmLabel={t("confirmDelete.confirm")}
        variant="danger"
        isLoading={deleteMutation.isPending}
      />
    </div>
  );
}
