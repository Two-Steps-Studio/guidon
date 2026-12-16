-- Every cloud project is kept on this computer except the ones the person
-- stopped keeping (desktop.ts keepNewProjects): new projects follow by
-- themselves, a removed one stays removed.
CREATE TABLE IF NOT EXISTS guidon_desktop.skipped_projects (
  project_id uuid PRIMARY KEY
);
