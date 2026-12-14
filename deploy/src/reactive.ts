/**
 * Reactive Build Pipeline Foundation
 *
 * This module provides a declarative, functional framework for decoupling
 * build step declarations from their implementations. It enables:
 * - Java 8-style fluent composition of build steps
 * - Higher-order function filtering for selective execution
 * - Traversable pipeline composition
 * - Effect evaluation only after pipeline validation
 * - Total functions for all pipeline computations
 *
 * @module deploy/src/reactive
 */

import { Readable } from "stream";

/**
 * Represents a single build step that can be composed into a pipeline.
 * Fully declarative - specifies what to do, not how to do it.
 */
export interface BuildStep<TInput, TOutput = TInput> {
  /** Name of the step for debugging and reporting */
  readonly name: string;

  /** Predicate to determine if this step should run */
  readonly predicate?: (input: TInput) => boolean;

  /** Transformation function (pure) */
  readonly transform: (input: TInput) => TOutput | Promise<TOutput>;

  /** Effect function (side effects allowed) */
  readonly effect?: (output: TOutput) => void | Promise<void>;
}

/**
 * A complete pipeline composed of multiple build steps.
 * All operations are total (defined for all inputs).
 */
export interface BuildPipeline<TInput, TOutput = TInput> {
  /** All steps in the pipeline */
  readonly steps: readonly BuildStep<TInput, TOutput>[];

  /** Compose another step into the pipeline */
  add(step: BuildStep<TInput, TOutput>): BuildPipeline<TInput, TOutput>;

  /** Filter steps by predicate */
  filter(
    predicate: (step: BuildStep<TInput, TOutput>) => boolean,
  ): BuildPipeline<TInput, TOutput>;

  /** Map over the output of each step */
  map<TNewOutput>(
    mapper: (output: TOutput, index: number) => TNewOutput,
  ): BuildPipeline<TInput, TNewOutput>;

  /** Validate that the pipeline is complete and ready for execution */
  validate(): ValidationResult;
}

/**
 * Result of pipeline validation
 */
export interface ValidationResult {
  readonly isValid: boolean;
  readonly errors: readonly Error[];
}

/**
 * Execute a pipeline and apply effects
 */
export interface Executor<TInput, TOutput = TInput> {
  /** Execute the pipeline with given input */
  execute(input: TInput): Promise<ExecutionResult<TOutput>>;

  /** Execute with optional timeout and error handling */
  executeWithFallback(input: TInput, fallback: TOutput): Promise<TOutput>;
}

/**
 * Result of pipeline execution
 */
export interface ExecutionResult<TOutput> {
  readonly output: TOutput;
  readonly executedSteps: readonly Array<{
    readonly name: string;
    readonly input: TInput;
    readonly output: TOutput;
  }>;
}

// ============================================================================
// Implementation: Reactive Pipeline Builder
// ============================================================================

/**
 * Builder for creating reactive pipelines with full type safety.
 * All operations are pure and total.
 */
export class ReactivePipelineBuilder<
  TInput,
  TOutput = TInput,
> implements BuildPipeline<TInput, TOutput> {
  private readonly steps: BuildStep<TInput, TOutput>[] = [];

  constructor(initialSteps: readonly BuildStep<TInput, TOutput> = []) {
    this.steps = [...initialSteps];
  }

  /**
   * Add a build step to the pipeline
   */
  public add(step: BuildStep<TInput, TOutput>): BuildPipeline<TInput, TOutput> {
    const newSteps = [...this.steps, step];
    return new ReactivePipelineBuilder<TInput, TOutput>(newSteps);
  }

  /**
   * Filter steps based on a predicate
   */
  public filter(
    predicate: (step: BuildStep<TInput, TOutput>) => boolean,
  ): BuildPipeline<TInput, TOutput> {
    const filteredSteps = this.steps.filter(predicate);
    return new ReactivePipelineBuilder<TInput, TOutput>(filteredSteps);
  }

  /**
   * Map over the output of each step
   */
  public map<TNewOutput>(
    mapper: (output: TOutput, index: number) => TNewOutput,
  ): BuildPipeline<TInput, TNewOutput> {
    const newSteps = this.steps.map((step, index) => ({
      ...step,
      transform: async (input: TInput): Promise<TNewOutput> => {
        const output = await step.transform(input);
        return mapper(output, index);
      },
    }));

    return new ReactivePipelineBuilder<TInput, TNewOutput>(newSteps);
  }

  /**
   * Validate the pipeline - checks for cycles and ensures total coverage
   */
  public validate(): ValidationResult {
    const errors: Error[] = [];

    // Check for cycles in the dependency graph (simple cycle detection)
    const visited = new Set<string>();
    const onStack = new Set<string>();

    function hasCycle(
      step: BuildStep<TInput, TOutput>,
      visited: Set<string>,
      onStack: Set<string>,
    ): boolean {
      const name = step.name;
      if (onStack.has(name)) {
        return true;
      }
      if (visited.has(name)) {
        return false;
      }

      visited.add(name);
      onStack.add(name);

      // For this implementation, we assume no dependencies between steps
      // (each step takes the previous output and produces the next input)
      // In a more complex system, you'd check dependencies here

      onStack.delete(name);
      return false;
    }

    // Check for total function coverage
    for (const step of this.steps) {
      if (typeof step.transform !== "function") {
        errors.push(
          new Error(
            `Step "${step.name}" has no transform function (not total)`,
          ),
        );
      }
    }

    // Check that all steps have unique names
    const names = new Set<string>();
    for (const step of this.steps) {
      if (names.has(step.name)) {
        errors.push(new Error(`Duplicate step name: "${step.name}"`));
      }
      names.add(step.name);
    }

    // Check for cycle detection
    for (const step of this.steps) {
      if (hasCycle(step, visited, onStack)) {
        errors.push(new Error(`Cycle detected in step "${step.name}"`));
      }
    }

    return {
      isValid: errors.length === 0,
      errors,
    };
  }

  /**
   * Get all steps (for external access)
   */
  public getSteps(): readonly BuildStep<TInput, TOutput>[] {
    return this.steps;
  }
}

// ============================================================================
// Implementation: Pipeline Executor
// ============================================================================

/**
 * Executes reactive pipelines with effect application
 */
export class PipelineExecutor<TInput, TOutput = TInput> implements Executor<
  TInput,
  TOutput
> {
  constructor(private readonly pipeline: BuildPipeline<TInput, TOutput>) {}

  /**
   * Execute the pipeline with given input
   */
  public async execute(input: TInput): Promise<ExecutionResult<TOutput>> {
    const result = await this.executeInternal(input);
    return {
      output: result.output,
      executedSteps: result.executedSteps,
    };
  }

  /**
   * Execute with fallback on error
   */
  public async executeWithFallback(
    input: TInput,
    fallback: TOutput,
  ): Promise<TOutput> {
    try {
      const execution = await this.execute(input);
      return execution.output;
    } catch (error) {
      console.warn(`Pipeline execution failed, using fallback:`, error);
      return fallback;
    }
  }

  private async executeInternal(
    input: TInput,
  ): Promise<ExecutionResult<TOutput>> {
    let currentInput: TInput = input;
    const executedSteps: Array<{
      name: string;
      input: TInput;
      output: TOutput;
    }> = [];

    for (const step of this.pipeline.getSteps()) {
      // Apply predicate filter if present
      if (step.predicate && !step.predicate(currentInput)) {
        // If predicate rejects, we skip execution but still record it as "would execute"
        executedSteps.push({
          name: step.name,
          input: currentInput,
          output: currentInput,
        });
        continue;
      }

      // Transform (pure function)
      const output = await step.transform(currentInput);

      // Apply effect (side effects)
      if (step.effect) {
        await step.effect(output);
      }

      // Record execution
      executedSteps.push({
        name: step.name,
        input: currentInput,
        output,
      });

      // Update for next step
      currentInput = output as TOutput;
    }

    return {
      output: currentInput as TOutput,
      executedSteps,
    };
  }
}

// ============================================================================
// Implementation: Higher-Order Filter Factory
// ============================================================================

/**
 * Factory for creating filtered pipelines based on criteria
 */
export interface FilterFactory<TInput, TOutput = TInput> {
  /**
   * Create a pipeline that only includes steps matching a predicate
   */
  include(
    predicate: (step: BuildStep<TInput, TOutput>) => boolean,
  ): BuildPipeline<TInput, TOutput>;

  /**
   * Create a pipeline that excludes steps matching a predicate
   */
  exclude(
    predicate: (step: BuildStep<TInput, TOutput>) => boolean,
  ): BuildPipeline<TInput, TOutput>;

  /**
   * Create a pipeline with only steps that have specific effects
   */
  withEffect(effectType: string): BuildPipeline<TInput, TOutput>;

  /**
   * Create a pipeline with only steps that have specific predicates
   */
  withPredicate(predicateName: string): BuildPipeline<TInput, TOutput>;
}

/**
 * Default implementation of filter factory
 */
export class FilterFactoryImpl<
  TInput,
  TOutput = TInput,
> implements FilterFactory<TInput, TOutput> {
  constructor(private readonly basePipeline: BuildPipeline<TInput, TOutput>) {}

  public include(
    predicate: (step: BuildStep<TInput, TOutput>) => boolean,
  ): BuildPipeline<TInput, TOutput> {
    return this.basePipeline.filter(predicate);
  }

  public exclude(
    predicate: (step: BuildStep<TInput, TOutput>) => boolean,
  ): BuildPipeline<TInput, TOutput> {
    return this.basePipeline.filter((step) => !predicate(step));
  }

  public withEffect(effectType: string): BuildPipeline<TInput, TOutput> {
    return this.basePipeline.filter((step) =>
      step.effect ? step.effect.toString().includes(effectType) : false,
    );
  }

  public withPredicate(predicateName: string): BuildPipeline<TInput, TOutput> {
    return this.basePipeline.filter(
      (step) =>
        step.predicate && step.predicate.toString().includes(predicateName),
    );
  }
}

/**
 * Create a new filter factory from a pipeline
 */
export function createFilterFactory<TInput, TOutput = TInput>(
  basePipeline: BuildPipeline<TInput, TOutput>,
): FilterFactory<TInput, TOutput> {
  return new FilterFactoryImpl<TInput, TOutput>(basePipeline);
}

// ============================================================================
// Implementation: Traversable Pipeline
// ============================================================================

/**
 * Traversal operations for pipelines
 */
export interface PipelineTraversal<TInput, TOutput = TInput> {
  /** Visit each step in the pipeline */
  visitAll(
    visitor: (step: BuildStep<TInput, TOutput>) => void | Promise<void>,
  ): Promise<void>;

  /** Visit steps that match a predicate */
  visitIf(
    predicate: (step: BuildStep<TInput, TOutput>) => boolean,
    visitor: (step: BuildStep<TInput, TOutput>) => void | Promise<void>,
  ): Promise<void>;

  /** Get all step names */
  getNames(): readonly string[];

  /** Get steps matching a predicate */
  find(
    predicate: (step: BuildStep<TInput, TOutput>) => boolean,
  ): BuildStep<TInput, TOutput> | undefined;

  /** Get all steps matching a predicate */
  findAll(
    predicate: (step: BuildStep<TInput, TOutput>) => boolean,
  ): readonly BuildStep<TInput, TOutput>[];
}

/**
 * Traversable pipeline implementation
 */
export class TraversablePipeline<
  TInput,
  TOutput = TInput,
> implements PipelineTraversal<TInput, TOutput> {
  constructor(private readonly pipeline: BuildPipeline<TInput, TOutput>) {}

  public async visitAll(
    visitor: (step: BuildStep<TInput, TOutput>) => void | Promise<void>,
  ): Promise<void> {
    for (const step of this.pipeline.getSteps()) {
      await visitor(step);
    }
  }

  public async visitIf(
    predicate: (step: BuildStep<TInput, TOutput>) => boolean,
    visitor: (step: BuildStep<TInput, TOutput>) => void | Promise<void>,
  ): Promise<void> {
    const matchingSteps = this.pipeline.getSteps().filter(predicate);
    for (const step of matchingSteps) {
      await visitor(step);
    }
  }

  public getNames(): readonly string[] {
    return this.pipeline.getSteps().map((step) => step.name);
  }

  public find(
    predicate: (step: BuildStep<TInput, TOutput>) => boolean,
  ): BuildStep<TInput, TOutput> | undefined {
    return this.pipeline.getSteps().find(predicate);
  }

  public findAll(
    predicate: (step: BuildStep<TInput, TOutput>) => boolean,
  ): readonly BuildStep<TInput, TOutput>[] {
    return this.pipeline.getSteps().filter(predicate);
  }

  /**
   * Combine two traversable pipelines
   */
  public combine(
    other: BuildPipeline<TInput, TOutput>,
  ): BuildPipeline<TInput, TOutput> {
    const combinedSteps = [...this.pipeline.getSteps(), ...other.getSteps()];
    return new ReactivePipelineBuilder<TInput, TOutput>(combinedSteps);
  }
}

// ============================================================================
// Implementation: Pipeline Validator
// ============================================================================

/**
 * Validates pipeline completeness and safety
 */
export class PipelineValidator<TInput, TOutput = TInput> {
  constructor(private readonly pipeline: BuildPipeline<TInput, TOutput>) {}

  /**
   * Check if pipeline is complete (all steps have required properties)
   */
  public checkCompleteness(): ValidationResult {
    const errors: Error[] = [];
    const warnings: Array<{ readonly step: string; readonly message: string }> =
      [];

    for (const step of this.pipeline.getSteps()) {
      // Check for total functions
      if (typeof step.transform !== "function") {
        errors.push(
          new Error(
            `Step "${step.name}" has no transform function (not total)`,
          ),
        );
      }

      // Check for null/undefined in output
      if (step.transform) {
        // We can't actually test this at runtime without running,
        // but we check at type level through TypeScript
      }

      // Warn if step has no predicate but could benefit from one
      if (!step.predicate && !step.effect) {
        warnings.push({
          step: step.name,
          message: "Step has no predicate or effect - always executes",
        });
      }
    }

    return {
      isValid: errors.length === 0,
      errors,
    };
  }

  /**
   * Check for cycles in dependency graph
   */
  public detectCycles(): readonly Error[] {
    const visited = new Set<string>();
    const onStack = new Set<string>();
    const errors: Error[] = [];

    function detectCycle(step: BuildStep<TInput, TOutput>): boolean {
      const name = step.name;
      if (onStack.has(name)) {
        return true;
      }
      if (visited.has(name)) {
        return false;
      }

      visited.add(name);
      onStack.add(name);

      // In this simple implementation, we assume no direct dependencies
      // between steps (each step consumes previous output)
      // A more complex implementation would check actual dependencies

      onStack.delete(name);
      return false;
    }

    for (const step of this.pipeline.getSteps()) {
      if (detectCycle(step)) {
        errors.push(new Error(`Cycle detected in step "${step.name}"`));
      }
    }

    return errors;
  }
}

/**
 * Check pipeline validity (completeness + cycles)
 */
export function validatePipeline<TInput, TOutput = TInput>(
  pipeline: BuildPipeline<TInput, TOutput>,
): ValidationResult {
  const validator = new PipelineValidator<TInput, TOutput>(pipeline);
  const completeness = validator.checkCompleteness();
  const cycles = validator.detectCycles();

  return {
    isValid: completeness.isValid && cycles.length === 0,
    errors: [...completeness.errors, ...cycles],
  };
}

// ============================================================================
// Predefined Build Steps for Project Context
// ============================================================================

/**
 * Common build step factory
 */
export const buildStep = {
  /**
   * Create a standard build step with transform and optional effect
   */
  create<TInput, TOutput>(
    name: string,
    transform: (input: TInput) => TOutput | Promise<TOutput>,
    effect?: (output: TOutput) => void | Promise<void>,
    predicate?: (input: TInput) => boolean,
  ): BuildStep<TInput, TOutput> {
    return {
      name,
      predicate,
      transform,
      effect,
    };
  },

  /**
   * Create a step that represents a pure computation
   */
  pure<TInput, TOutput>(
    name: string,
    transform: (input: TInput) => TOutput,
  ): BuildStep<TInput, TOutput> {
    return buildStep.create(name, transform, undefined, undefined);
  },

  /**
   * Create a step with side effects
   */
  withEffect<TInput, TOutput>(
    name: string,
    transform: (input: TInput) => TOutput | Promise<TOutput>,
    effect: (output: TOutput) => void | Promise<void>,
  ): BuildStep<TInput, TOutput> {
    return buildStep.create(name, transform, effect, undefined);
  },

  /**
   * Create a conditional step
   */
  conditional<TInput, TOutput>(
    name: string,
    predicate: (input: TInput) => boolean,
    transform: (input: TInput) => TOutput | Promise<TOutput>,
    effect?: (output: TOutput) => void | Promise<void>,
  ): BuildStep<TInput, TOutput> {
    return buildStep.create(name, transform, effect, predicate);
  },
};

// ============================================================================
// Project-Specific Build Steps (Placeholder)
// ============================================================================

/**
 * Example: Check if drift report exists
 */
export const checkDriftReport = buildStep.conditional(
  "check-drift-report",
  async (input) => {
    // Check if drift-report.json exists
    const fs = await import("fs");
    const path = await import("path");
    const driftReportPath = path.join(
      input.projectRoot,
      "public",
      "documents",
      "drift-report.json",
    );
    return fs.existsSync(driftReportPath);
  },
  async (input) => ({
    ...input,
    driftReportExists: true,
  }),
);

/**
 * Example: Build xp.css
 */
export const buildXpCss = buildStep.withEffect(
  "build-xp-css",
  async (input) => {
    // This would be replaced with actual xp.css build logic
    return { ...input, xpCssBuilt: true };
  },
  async (output) => {
    // This would run the actual build command
    console.log("Building xp.css...");
    // await exec('npm --prefix xp.css run build', { cwd: input.projectRoot });
  },
);

/**
 * Example: Validate policy
 */
export const validatePolicy = buildStep.withEffect(
  "validate-policy",
  async (input) => {
    // This would read and validate the drift report
    return { ...input, policyValidated: true };
  },
  async (output) => {
    // This would execute npm run verify:policy
    console.log("Validating policy...");
    // await exec('npm run verify:policy', { cwd: input.projectRoot });
  },
);

/**
 * Example: Install dependencies
 */
export const installDependencies = buildStep.withEffect(
  "install-dependencies",
  async (input) => ({
    ...input,
    nodeModulesInstalled: true,
  }),
  async (output) => {
    console.log("Installing dependencies...");
    // await exec('npm install', { cwd: input.projectRoot });
  },
);

/**
 * Example: Run Vite build
 */
export const viteBuild = buildStep.withEffect(
  "vite-build",
  async (input) => {
    // Vite builds will populate the dist/ directory
    return { ...input, viteBuildComplete: true };
  },
  async (output) => {
    console.log("Running Vite build...");
    // await exec('npm run build', { cwd: input.projectRoot });
  },
);

// ============================================================================
// Example: Creating a simplified build pipeline
// ============================================================================

/**
 * Create a basic build pipeline
 */
export function createBasicPipeline<TInput, TOutput = TInput>(
  steps: readonly BuildStep<TInput, TOutput> = [],
): BuildPipeline<TInput, TOutput> {
  return new ReactivePipelineBuilder<TInput, TOutput>(steps);
}

/**
 * Create a ready-to-execute pipeline with validation
 */
export function createValidatedPipeline<TInput, TOutput = TInput>(
  steps: readonly BuildStep<TInput, TOutput> = [],
): { pipeline: BuildPipeline<TInput, TOutput>; validation: ValidationResult } {
  const pipeline = new ReactivePipelineBuilder<TInput, TOutput>(steps);
  const validation = validatePipeline<TInput, TOutput>(pipeline);

  return { pipeline, validation };
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Compose multiple pipelines together
 */
export function composePipelines<TInput, TOutput = TInput>(
  ...pipelines: readonly BuildPipeline<TInput, TOutput>[]
): BuildPipeline<TInput, TOutput> {
  const combinedSteps = pipelines.flatMap((p) => p.getSteps());
  return new ReactivePipelineBuilder<TInput, TOutput>(combinedSteps);
}

/**
 * Create a pipeline that runs only certain steps
 */
export function createFilteredPipeline<TInput, TOutput = TInput>(
  baseSteps: readonly BuildStep<TInput, TOutput>,
  includePredicate: (step: BuildStep<TInput, TOutput>) => boolean,
): BuildPipeline<TInput, TOutput> {
  const filteredSteps = baseSteps.filter(includePredicate);
  return new ReactivePipelineBuilder<TInput, TOutput>(filteredSteps);
}

/**
 * Create a pipeline that excludes certain steps
 */
export function createExcludingPipeline<TInput, TOutput = TInput>(
  baseSteps: readonly BuildStep<TInput, TOutput>,
  excludePredicate: (step: BuildStep<TInput, TOutput>) => boolean,
): BuildPipeline<TInput, TOutput> {
  const filteredSteps = baseSteps.filter((step) => !excludePredicate(step));
  return new ReactivePipelineBuilder<TInput, TOutput>(filteredSteps);
}

/**
 * Log pipeline execution for debugging
 */
export async function logPipelineExecution<TInput, TOutput = TInput>(
  pipeline: BuildPipeline<TInput, TOutput>,
): Promise<void> {
  const traversal = new TraversablePipeline<TInput, TOutput>(pipeline);
  await traversal.visitAll(async (step) => {
    console.log(`Pipeline step: ${step.name}`);
  });
}

export {
  BuildStep,
  BuildPipeline,
  Executor,
  ExecutionResult,
  ValidationResult,
  FilterFactory,
  PipelineTraversal,
};
