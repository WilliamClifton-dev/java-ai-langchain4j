import { describeError, Food, FoodPage } from './model';

export interface SearchState { items: Food[]; phase: 'idle' | 'loading' | 'ready' | 'error'; more: boolean; error: string }
const empty = (): SearchState => ({ items: [], phase: 'idle', more: false, error: '' });
type Schedule = (fn: () => void) => () => void;
const delay: Schedule = fn => { const timer = setTimeout(fn, 300); return () => clearTimeout(timer); };

export class FoodSearch {
  private keyword = '';
  private page = 0;
  private generation = 0;
  private state = empty();
  private cancelTimer?: () => void;

  constructor(private readonly find: (keyword: string, page: number) => Promise<FoodPage>,
    private readonly render: (state: SearchState) => void, private readonly schedule: Schedule = delay) {}

  setKeyword(input: string) {
    this.cancelTimer?.();
    this.keyword = input.trim().slice(0, 160);
    this.page = 0;
    const generation = ++this.generation;
    this.publish({ ...empty(), phase: 'loading' });
    this.cancelTimer = this.schedule(() => { void this.fetch(generation); });
  }

  loadMore() { if (this.state.phase === 'ready' && this.state.more) void this.fetch(this.generation); }
  retry() { if (this.state.phase === 'error') void this.fetch(this.generation); }
  dispose() { this.cancelTimer?.(); this.generation++; }

  private async fetch(generation: number) {
    if (generation !== this.generation) return;
    this.publish({ ...this.state, phase: 'loading', error: '' });
    try {
      const result = await this.find(this.keyword, this.page);
      if (generation !== this.generation) return;
      const unique = new Map(this.state.items.map(item => [item.id, item]));
      for (const item of result.items) unique.set(item.id, item);
      this.page = result.page + 1;
      this.publish({ items: Array.from(unique.values()), phase: 'ready', error: '', more: this.page * result.pageSize < result.totalItems });
    } catch (error) {
      if (generation === this.generation) this.publish({ ...this.state, phase: 'error', error: describeError(error) });
    }
  }

  private publish(state: SearchState) { this.state = state; this.render(state); }
}
