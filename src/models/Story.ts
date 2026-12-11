export interface Story {
  /** Numeric Jira issue id (needed for Zephyr issue links). */
  id: string;
  storyId: string;
  summary: string;
  description: string;
  acceptanceCriteria: string;
  labels: string[];
  priority: string;
  components: string[];
}

export interface StoryComment {
  id: string;
  author: string;
  created: string;
  body: string;
}

export interface StoryAttachment {
  id: string;
  filename: string;
  mimeType: string;
  /** Size in bytes. */
  size: number;
  created: string;
  author: string;
  contentUrl: string;
  /** Image attachment metadata. */
  isImage: boolean;
  thumbnailUrl: string | null;
}

/** Everything fetched from Jira for one story. */
export interface StoryBundle {
  story: Story;
  comments: StoryComment[];
  attachments: StoryAttachment[];
}
