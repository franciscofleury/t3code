import { createProjectBoardEnvironmentAtoms } from "@t3tools/client-runtime/state/project-boards";

import { connectionAtomRuntime } from "../connection/runtime";

export const projectBoardEnvironment = createProjectBoardEnvironmentAtoms(connectionAtomRuntime);
