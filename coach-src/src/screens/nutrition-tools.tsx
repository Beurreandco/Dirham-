/** PLACEHOLDER — replaced by the real nutrition tools. */
import type { VNode } from 'preact';
import type { ISODate } from '../lib/dates';
import type { Client, MealKey, MealPlan } from '../store/types';
import { toast } from '../ui/overlays';

const soon = () => toast('Coming together…');
export function openFoodPicker(_opts: { clientId: string; date: ISODate; meal: MealKey }): void { soon(); }
export function openMealPlanEditor(_opts: { plan?: MealPlan } = {}): Promise<MealPlan | undefined> { soon(); return Promise.resolve(undefined); }
export function openTargetsEditor(_client: Client): void { soon(); }
export function openAssignMealPlan(_client: Client, _plan?: MealPlan): void { soon(); }
export function MealPlansLibrary(): VNode { return <p class="muted">Meal plans</p>; }
export function FoodsLibrary(): VNode { return <p class="muted">Foods</p>; }
