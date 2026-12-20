import { isRoutePlanner, type RoutePlanner } from '../env/survivalPlanner';

/** Candidate actions offered to the linear policy: every legal move ('none')
 *  or the moves a route planner allows. Training (exploration and the
 *  Bellman target) and greedy play (evaluation, watch) each have their own. */
export type ActionSet = 'none' | RoutePlanner;
export interface ActionSets { train: ActionSet; play: ActionSet }

export const NO_ACTION_FILTER: ActionSets = { train: 'none', play: 'none' };
export const isActionSet = (value: unknown): value is ActionSet => value === 'none' || isRoutePlanner(value);

/** The settings policy files and bench flags used before action sets were
 *  separate: one guard switch for both purposes, a training planner, and an
 *  optional play planner (null = the training planner). */
export interface LegacyRouteSettings { routeGuard: boolean; routePlanner: RoutePlanner; playPlanner: RoutePlanner | null }

/** Same behavior as before: with the guard off, both purposes use every legal
 *  move whatever the planners say. */
export const fromLegacy = ({ routeGuard, routePlanner, playPlanner }: LegacyRouteSettings): ActionSets =>
  routeGuard ? { train: routePlanner, play: playPlanner ?? routePlanner } : NO_ACTION_FILTER;

/** The nearest legacy settings, for applying a legacy flag on top of loaded
 *  sets. Training without a filter but playing with one has no legacy form;
 *  it maps to guard off, the legacy reading of train 'none'. */
export const toLegacy = ({ train, play }: ActionSets): LegacyRouteSettings => train === 'none'
  ? { routeGuard: false, routePlanner: play === 'none' ? 'escape' : play, playPlanner: null }
  : { routeGuard: true, routePlanner: train, playPlanner: play === train || play === 'none' ? null : play };

export const describeActionSets = ({ train, play }: ActionSets): string => `train ${train}, play ${play}`;
