import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { ResourceDto } from '@/api/generated/model';
import { resourcesCreate, resourcesUpdate } from '@/api/generated/resources/resources';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { applyServerErrors } from '@/lib/form-errors';
import { RESOURCE_TYPE_LABEL } from '@/lib/labels';
import { invalidateResources } from '@/lib/query-keys';
import {
  QUARTER_TIMES,
  RESOURCE_FIELD_MAP,
  RESOURCE_FORM_FIELDS,
  resourceFormSchema,
  timeZoneOptions,
  toApiBody,
  toFormValues,
  type ResourceFormValues,
} from '@/lib/resource-schema';

/** Create (no `resource`) or edit a resource. Server validation errors land on their fields. */
export function ResourceFormDialog({ resource, onClose }: { resource?: ResourceDto; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ResourceFormValues>({ resolver: zodResolver(resourceFormSchema), defaultValues: toFormValues(resource) });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      if (resource) await resourcesUpdate(resource.id, toApiBody(values));
      else await resourcesCreate(toApiBody(values));
      toast.success(resource ? 'Ресурс оновлено' : 'Ресурс створено');
      await invalidateResources(queryClient);
      onClose();
    } catch (error) {
      setFormError(applyServerErrors(error, form.setError, RESOURCE_FORM_FIELDS, RESOURCE_FIELD_MAP));
    }
  });

  const fieldError = (name: keyof ResourceFormValues) =>
    errors[name] && (
      <p className="text-sm text-destructive" id={`${name}-error`}>
        {errors[name]?.message}
      </p>
    );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{resource ? `Редагувати «${resource.name}»` : 'Новий ресурс'}</DialogTitle>
          <DialogDescription>Робочі години однакові щодня й задаються в часовому поясі офісу.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4" noValidate>
          {formError && (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
          <div className="space-y-2">
            <Label htmlFor="rf-name">Назва</Label>
            <Input id="rf-name" aria-invalid={!!errors.name} {...form.register('name')} />
            {fieldError('name')}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="rf-type">Тип</Label>
              <NativeSelect id="rf-type" {...form.register('type')}>
                {(['ROOM', 'DESK', 'EQUIPMENT'] as const).map((t) => (
                  <option key={t} value={t}>
                    {RESOURCE_TYPE_LABEL[t]}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rf-capacity">Місткість</Label>
              <Input id="rf-capacity" type="number" min={1} max={1000} aria-invalid={!!errors.capacity} {...form.register('capacity', { valueAsNumber: true })} />
              {fieldError('capacity')}
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="rf-tz">Часовий пояс офісу</Label>
            <NativeSelect id="rf-tz" aria-invalid={!!errors.timezone} {...form.register('timezone')}>
              {timeZoneOptions(resource?.timezone).map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </NativeSelect>
            {fieldError('timezone')}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="rf-start">Початок роботи</Label>
              <NativeSelect id="rf-start" aria-invalid={!!errors.start} {...form.register('start')}>
                {QUARTER_TIMES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </NativeSelect>
              {fieldError('start')}
            </div>
            <div className="space-y-2">
              <Label htmlFor="rf-end">Кінець роботи</Label>
              <NativeSelect id="rf-end" aria-invalid={!!errors.end} {...form.register('end')}>
                {QUARTER_TIMES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </NativeSelect>
              {fieldError('end')}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Скасувати
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {resource ? 'Зберегти' : 'Створити'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
