import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';

/** Prints one PASS/FAIL line per smoke step (with the exact failure reason) at the end of the run. */
export default class SummaryReporter implements Reporter {
  private rows = new Map<string, { status: string; note: string }>();
  private order: string[] = [];
  onTestEnd(test: TestCase, result: TestResult) {
    const key = test.title;
    if (!this.order.includes(key)) this.order.push(key);
    const err = result.errors.map((e) => (e.message ?? '').replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '').split('\n').filter(Boolean).slice(0, 2).join(' | ')).join(' || ');
    const notes = test.annotations.filter((a) => a.type === 'note').map((a) => `note: ${a.description}`).join(' | ');
    this.rows.set(key, { status: result.status === 'passed' ? 'PASS' : result.status === 'skipped' ? 'SKIP' : 'FAIL', note: err || notes });
  }
  onEnd() {
    const w = Math.max(...this.order.map((s) => s.length), 10);
    const out = ['', '=========== PulsePilot smoke summary ===========', `${'Step'.padEnd(w)}  Result  Failure reason`];
    for (const k of this.order) { const r = this.rows.get(k)!; out.push(`${k.padEnd(w)}  ${r.status.padEnd(6)}  ${r.note}`); }
    const failed = this.order.filter((k) => this.rows.get(k)!.status !== 'PASS').length;
    out.push(`${this.order.length - failed}/${this.order.length} steps passed`, '=================================================');
    console.log(out.join('\n'));
  }
}
