import type { Project } from '@elswarm/shared';

/** The links of a project. They lead to what strangers have made, so they get no access to this page. */
export function ProjectLinks({ project }: { project: Project }) {
  const links = [
    { text: 'Code', address: project.repository },
    { text: 'Demo', address: project.demo },
  ];
  return (
    <span className="flex gap-4">
      {links.map(
        ({ text, address }) =>
          address && (
            <a
              key={text}
              href={address}
              target="_blank"
              rel="noreferrer nofollow"
              aria-label={`${text} of ${project.title}`}
              className="underline"
            >
              {text}
            </a>
          ),
      )}
    </span>
  );
}
