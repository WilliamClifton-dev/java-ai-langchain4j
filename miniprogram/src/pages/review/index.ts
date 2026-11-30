import { ApiError } from '../../api/contract';
import { routes, syncAuthRoute } from '../../auth/navigation';
import { session } from '../../auth/runtime';
import { nutrition } from '../../nutrition/runtime';
import { invalidReviewDate, isReviewId, reviewDates, reviewError, WeeklyReview } from '../../review/model';
import { reviews } from '../../review/runtime';
import { dateInRange } from '../../tracking/dates';
import { trackingOwner } from '../../tracking/write';

interface ReviewPageSession {
  owner: string;
  initialReviewId?: string;
  unsubscribe?: () => void;
}
const pageSessions = new WeakMap<object, ReviewPageSession>();
const owns = (page: object, scope: ReviewPageSession) => pageSessions.get(page) === scope && trackingOwner() === scope.owner;

const initialData = () => ({
  ready: false, timeZone: '', today: '', firstDate: '', windowEnd: '', datesLoading: false, datesError: '',
  pending: '' as '' | 'generate' | 'detail', review: null as WeeklyReview | null, detailId: '', error: '', notice: '', offerPlan: false,
});

Page({
  data: initialData(),
  onLoad(options: Record<string, string | undefined> = {}) {
    const owner = trackingOwner();
    if (!owner) return;
    const scope: ReviewPageSession = { owner, initialReviewId: options.reviewId };
    pageSessions.set(this, scope);
    scope.unsubscribe = session.subscribe(() => { if (!owns(this, scope)) this.clear(); });
  },
  onShow() {
    const scope = pageSessions.get(this);
    syncAuthRoute();
    if (!scope || !owns(this, scope)) return;
    this.setData({ ready: true });
    if (!this.data.pending) void this.loadDates();
    if (scope.initialReviewId !== undefined) {
      const reviewId = scope.initialReviewId;
      scope.initialReviewId = undefined;
      if (isReviewId(reviewId)) {
        this.setData({ detailId: reviewId });
        void this.showDetail();
      } else {
        this.setData({ error: reviewError(new ApiError('INVALID_WEEKLY_REVIEW_ID', 'Invalid review ID')) });
      }
    }
  },
  onUnload() { this.clear(); },
  clear() {
    pageSessions.get(this)?.unsubscribe?.();
    pageSessions.delete(this);
    this.setData(initialData());
  },
  async loadDates() {
    const scope = pageSessions.get(this);
    if (!scope || !owns(this, scope) || this.data.datesLoading) return;
    this.setData({ datesLoading: true, datesError: '' });
    try {
      const { timeZone } = await nutrition.profile();
      if (!owns(this, scope)) return;
      const dates = reviewDates(timeZone);
      if (!dates) {
        this.setData({ datesError: '当前设备无法识别档案时区，无法选择复盘日期。' });
        return;
      }
      const selected = this.data.windowEnd;
      const keepSelected = timeZone === this.data.timeZone && dateInRange(selected, dates.firstDate, dates.today);
      this.setData({ timeZone, ...dates, windowEnd: keepSelected ? selected : dates.today });
    } catch (error) {
      if (owns(this, scope)) this.setData({ datesError: reviewError(error) });
    } finally {
      if (owns(this, scope)) this.setData({ datesLoading: false });
    }
  },
  changeDate(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const { today, firstDate, pending, datesLoading, datesError } = this.data;
    if (!this.data.ready || !trackingOwner() || pending || datesLoading || datesError) return;
    const windowEnd = event.detail.value;
    if (!dateInRange(windowEnd, firstDate, today)) {
      this.setData({ error: invalidReviewDate });
      return;
    }
    this.setData({ windowEnd, review: null, detailId: '', notice: '', error: '', offerPlan: false });
  },
  async generate() {
    const scope = pageSessions.get(this);
    const { timeZone, windowEnd, pending, datesLoading, datesError } = this.data;
    if (!scope || !owns(this, scope) || pending || datesLoading || datesError || !windowEnd) return;
    // Refresh the bounds if the page has stayed open across midnight in the profile time zone.
    const dates = reviewDates(timeZone);
    if (!dates) {
      this.setData({ error: invalidReviewDate });
      return;
    }
    if (!dateInRange(windowEnd, dates.firstDate, dates.today)) {
      this.setData({ ...dates, windowEnd: dates.today, review: null, detailId: '', notice: '', error: invalidReviewDate, offerPlan: false });
      return;
    }
    this.setData({ ...dates, pending: 'generate', review: null, detailId: '', notice: '', error: '', offerPlan: false });
    try {
      const { review, replayed } = await reviews.generate(windowEnd);
      if (owns(this, scope)) this.setData({ review, detailId: review.id, notice: replayed ? '已读取已有复盘。' : '已生成复盘。' });
    } catch (error) {
      if (owns(this, scope)) this.setData({ error: reviewError(error),
        offerPlan: error instanceof ApiError && error.status === 409 && error.code === 'WEEKLY_REVIEW_PREREQUISITE_NOT_MET' });
    } finally {
      if (owns(this, scope)) this.setData({ pending: '' });
    }
  },
  openPlan() {
    const scope = pageSessions.get(this);
    if (!scope || !owns(this, scope) || !this.data.offerPlan || this.data.pending) return;
    wx.navigateTo({ url: `/${routes.plan}`,
      fail: () => wx.showToast({ title: '无法打开方案页，请重试', icon: 'none' }) });
  },
  async showDetail() {
    const scope = pageSessions.get(this);
    const { detailId, pending } = this.data;
    if (!scope || !owns(this, scope) || pending || !detailId) return;
    this.setData({ pending: 'detail', review: null, notice: '', error: '', offerPlan: false });
    try {
      const review = await reviews.detail(detailId);
      if (owns(this, scope)) this.setData({ review });
    } catch (error) {
      if (owns(this, scope)) this.setData({ error: reviewError(error) });
    } finally {
      if (owns(this, scope)) this.setData({ pending: '' });
    }
  },
});
