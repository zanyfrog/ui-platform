import { mountVisualArtifact } from '@ui-platform/visual-artifacts/runtime';
import { definition, platformComponents, packages } from 'virtual:uip-application-composition';

const runtime = { components: platformComponents, packages };
const shell = definition.shells.find(({ metadata }) => metadata.artifactId === 'art_ux11_platform_shell')!;
const applications = definition.pages.find(({ metadata }) => metadata.artifactId === 'art_ux11_applications')!;

export function mountPlatformLayout(navigation: HTMLElement, tools: HTMLElement, workspace: HTMLElement) {
  navigation.slot = 'navigation';
  tools.slot = 'tools';
  workspace.slot = 'workspace';
  return mountVisualArtifact(shell, { ...runtime, slots: [navigation, tools, workspace] });
}

export function mountApplicationsHeading() {
  return mountVisualArtifact(applications, runtime);
}
