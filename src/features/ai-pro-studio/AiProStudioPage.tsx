import { useState } from 'react';
import { Check, Layers, Plus, Store, Workflow } from 'lucide-react';
import { useAiProStore } from '@/shared/ai-pro/aiProStore';
import { cn } from '@/shared/lib/cn';
import { MyStrategiesView } from './MyStrategiesView';
import {
  StepCreateStrategy,
  type StrategyExecutionType,
} from './StepCreateStrategy';
import { StepDeployApproval } from './StepDeployApproval';
import { StrategyBacktestDrawer } from './StrategyBacktestDrawer';
import { StrategyCanvas } from './StrategyCanvas';
import { StrategyHubView } from './StrategyHubView';

type StudioView = 'studio' | 'hub' | 'running';
type WorkflowStep = 1 | 2 | 3 | 4;

const steps = ['创建策略', '策略画布', '历史回测', '批准运行'];
const views = [
  { id: 'studio', title: '策略工作室', icon: Workflow },
  { id: 'hub', title: '策略广场', icon: Store },
  { id: 'running', title: '策略管理', icon: Layers },
] as const;

export function AiProStudioPage() {
  const strategies = useAiProStore((s) => s.strategies);
  const activeStrategyId = useAiProStore((s) => s.activeStrategyId);
  const quota = useAiProStore(s => s.guardrails.maxConcurrentStrategies);
  const deployments = useAiProStore((s) => s.deployments);
  const setActiveStrategy = useAiProStore((s) => s.setActiveStrategy);

  const [view, setView] = useState<StudioView>('studio');
  const [step, setStep] = useState<WorkflowStep>(1);
  const [executionType, setExecutionType] = useState<StrategyExecutionType>('CONTINUOUS');

  const activeStrategy =
    strategies.find((s) => s.id === activeStrategyId) ?? strategies[0];
  const activeDeployments = deployments.filter((d) => d.status !== 'DEACTIVATED').length;

  function goToStep(next: WorkflowStep) {
    setStep(next);
  }

  return (
    <main className="@container/studio flex h-full min-h-0 min-w-0 flex-col bg-background/60 text-foreground">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-card px-3 py-2 @[600px]/studio:px-5">
        <nav aria-label="AI 策略" className="flex max-w-full items-center gap-1 overflow-x-auto">
          {views.map(({ id, title, icon: Icon }) => (
            <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}
              className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium transition-colors @[500px]/studio:px-3',
                view === id ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground')}>
              <Icon className="hidden size-4 @[440px]/studio:block" />{title}
              {id === 'running' && <span className="text-[11px] text-muted-foreground font-tabular">{activeDeployments}/{quota}</span>}
            </button>
          ))}
        </nav>
        {view === 'studio' && (
          <div className="flex min-w-0 max-w-full items-center gap-2 text-xs">
            <select aria-label="选择已有策略" value={activeStrategyId} onChange={e => { setActiveStrategy(e.target.value); setStep(2); }}
              className="min-w-0 max-w-56 flex-1 truncate rounded-lg border border-border bg-muted px-2.5 py-2">
              {strategies.map(s => <option key={s.id} value={s.id}>{s.name} · {s.version}</option>)}
            </select>
            <button onClick={() => setStep(1)} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border px-2.5 py-2 hover:bg-secondary">
              <Plus size={14} />新建策略
            </button>
          </div>
        )}
      </header>
      {view === 'studio' && (
        <nav aria-label="策略创建四步向导" className="mx-auto flex w-full max-w-[820px] shrink-0 items-center justify-between gap-1 px-3 py-3 @[600px]/studio:gap-3 @[600px]/studio:px-6 @[600px]/studio:py-5">
          {steps.map((title, index) => {
            const number = (index + 1) as WorkflowStep;
            return (
              <div key={title} className={cn('flex min-w-0 items-center gap-1 @[600px]/studio:gap-3', index > 0 && 'flex-1')}>
                {index > 0 && <div className="h-px flex-1 bg-border" />}
                <button onClick={() => goToStep(number)} aria-label={title} aria-current={step === number ? 'step' : undefined}
                  className={cn('flex flex-col items-center gap-1 text-[11px] transition-colors @[480px]/studio:flex-row @[480px]/studio:gap-2 @[480px]/studio:text-xs',
                    step === number ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground')}>
                  <span className={cn('grid size-5 place-items-center rounded-full border font-tabular @[600px]/studio:size-6',
                    step === number ? 'border-foreground bg-primary text-primary-foreground' : 'border-border bg-card')}>
                    {step > number ? <Check size={13} /> : number}
                  </span>
                  {title}
                </button>
              </div>
            );
          })}
        </nav>
      )}
      {/* 主内容区域 */}
      <div className={cn('mx-auto min-h-0 w-full max-w-[1340px] flex-1 overflow-auto px-3 pb-3 @[600px]/studio:px-5 @[600px]/studio:pb-5', view !== 'studio' && 'pt-4')}>
        {view === 'studio' && activeStrategy && (
          <div className="h-full min-h-[390px]">
            {step === 1 && (
              <StepCreateStrategy
                executionType={executionType}
                onExecutionTypeChange={setExecutionType}
                onProceedToCanvas={() => goToStep(2)}
              />
            )}

            {step === 2 && (
              <StrategyCanvas
                executionType={executionType}
                onBackToCreate={() => goToStep(1)}
                onProceedToBacktest={() => goToStep(3)}
                onProceedToDeploy={() => goToStep(4)}
              />
            )}

            {step === 3 && (
              <StrategyBacktestDrawer
                strategy={activeStrategy}
                onBackToCanvas={() => goToStep(2)}
                onProceedToDeploy={() => goToStep(4)}
              />
            )}

            {step === 4 && (
              <StepDeployApproval
                key={activeStrategy.id + activeStrategy.version}
                strategy={activeStrategy}
                executionType={executionType}
                onBackToBacktest={() => goToStep(3)}
                onDeployed={() => setView('running')}
              />
            )}
          </div>
        )}

        {view === 'hub' && (
          <StrategyHubView
            onOpenStudio={() => {
              setStep(2);
              setView('studio');
            }}
          />
        )}

        {view === 'running' && (
          <MyStrategiesView
            marked={false}
            onEditStrategy={(strategyId) => {
              setActiveStrategy(strategyId);
              setStep(2);
              setView('studio');
            }}
          />
        )}
      </div>
    </main>
  );
}
