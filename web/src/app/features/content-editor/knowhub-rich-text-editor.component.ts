import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Editor } from '@tiptap/core';
import type { ProseMirrorJson } from '@knowhub/contracts';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { MediaApiService } from '../../api/media-api.service';
import { assertExtensionsMatchAllowList, buildKnowhubTiptapExtensions } from './allow-list-parity';
import { stripRichTextJsonForAllowList } from './strip-rich-text-json';
import { uploadImageAndWaitReady } from './image-upload-orchestrator';

@Component({
  selector: 'app-knowhub-rich-text-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'block space-y-2' },
  template: `
    <div class="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-50 p-2">
      <button
        type="button"
        class="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 hover:bg-slate-100 disabled:opacity-40"
        (click)="toggleBold()"
        [disabled]="!editorReady()"
      >
        {{ 'contentEditor.toolbar.bold' | transloco }}
      </button>
      <button
        type="button"
        class="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 hover:bg-slate-100 disabled:opacity-40"
        (click)="toggleItalic()"
        [disabled]="!editorReady()"
      >
        {{ 'contentEditor.toolbar.italic' | transloco }}
      </button>
      <button
        type="button"
        class="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 hover:bg-slate-100 disabled:opacity-40"
        (click)="toggleUnderline()"
        [disabled]="!editorReady()"
      >
        {{ 'contentEditor.toolbar.underline' | transloco }}
      </button>
      <button
        type="button"
        class="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 hover:bg-slate-100 disabled:opacity-40"
        (click)="toggleStrike()"
        [disabled]="!editorReady()"
      >
        {{ 'contentEditor.toolbar.strike' | transloco }}
      </button>
      <button
        type="button"
        class="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 hover:bg-slate-100 disabled:opacity-40"
        (click)="toggleCode()"
        [disabled]="!editorReady()"
      >
        {{ 'contentEditor.toolbar.code' | transloco }}
      </button>
      <button
        type="button"
        class="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 hover:bg-slate-100 disabled:opacity-40"
        (click)="setHeading(2)"
        [disabled]="!editorReady()"
      >
        H2
      </button>
      <button
        type="button"
        class="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 hover:bg-slate-100 disabled:opacity-40"
        (click)="setHeading(3)"
        [disabled]="!editorReady()"
      >
        H3
      </button>
      <button
        type="button"
        class="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 hover:bg-slate-100 disabled:opacity-40"
        (click)="toggleBulletList()"
        [disabled]="!editorReady()"
      >
        {{ 'contentEditor.toolbar.list' | transloco }}
      </button>
      <button
        type="button"
        class="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 hover:bg-slate-100 disabled:opacity-40"
        (click)="toggleOrderedList()"
        [disabled]="!editorReady()"
      >
        {{ 'contentEditor.toolbar.numberedList' | transloco }}
      </button>
      <button
        type="button"
        class="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 hover:bg-slate-100 disabled:opacity-40"
        (click)="toggleBlockquote()"
        [disabled]="!editorReady()"
      >
        {{ 'contentEditor.toolbar.quote' | transloco }}
      </button>
      <button
        type="button"
        class="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 hover:bg-slate-100 disabled:opacity-40"
        (click)="toggleCodeBlock()"
        [disabled]="!editorReady()"
      >
        {{ 'contentEditor.toolbar.codeBlock' | transloco }}
      </button>
      <button
        type="button"
        class="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 hover:bg-slate-100 disabled:opacity-40"
        (click)="setHorizontalRule()"
        [disabled]="!editorReady()"
      >
        HR
      </button>
      <button
        type="button"
        class="rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 hover:bg-slate-100 disabled:opacity-40"
        (click)="setLink()"
        [disabled]="!editorReady()"
      >
        {{ 'contentEditor.toolbar.link' | transloco }}
      </button>
      <label
        class="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 hover:bg-slate-100"
      >
        {{ 'contentEditor.toolbar.image' | transloco }}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif"
          class="sr-only"
          (change)="onImageSelected($event)"
          [disabled]="!editorReady() || imageUploading()"
        />
      </label>
    </div>
    @if (imageUploading()) {
      <p class="text-sm text-slate-600">{{ 'contentEditor.imageUploading' | transloco }}</p>
    }
    @if (imageErrorKey()) {
      <p class="text-sm text-red-700">{{ imageErrorKey()! | transloco }}</p>
    }
    <div
      #host
      class="prose prose-slate max-w-none min-h-[16rem] rounded-lg border border-slate-300 bg-white px-3 py-2 focus-within:ring-2 focus-within:ring-slate-400"
    ></div>
  `,
})
export class KnowhubRichTextEditorComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly mediaApi = inject(MediaApiService);
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');

  readonly initialJson = input.required<ProseMirrorJson>();
  readonly bodyJsonChange = output<ProseMirrorJson>();

  readonly editorReady = signal(false);
  readonly imageUploading = signal(false);
  readonly imageErrorKey = signal<string | null>(null);

  private editor: Editor | undefined;

  constructor() {
    afterNextRender(() => {
      const extensions = buildKnowhubTiptapExtensions();
      assertExtensionsMatchAllowList(extensions);

      this.editor = new Editor({
        element: this.host().nativeElement,
        extensions,
        content: this.initialJson(),
        onUpdate: ({ editor }) => {
          const json = editor.getJSON() as ProseMirrorJson;
          this.bodyJsonChange.emit(stripRichTextJsonForAllowList(json));
        },
      });
      this.editorReady.set(true);

      this.destroyRef.onDestroy(() => {
        this.editor?.destroy();
        this.editorReady.set(false);
      });
    });

    effect(() => {
      const json = this.initialJson();
      if (this.editor && !this.editor.isDestroyed) {
        const current = this.editor.getJSON();
        if (JSON.stringify(current) !== JSON.stringify(json)) {
          this.editor.commands.setContent(json, { emitUpdate: false });
        }
      }
    });
  }

  toggleBold(): void {
    this.editor?.chain().focus().toggleBold().run();
  }

  toggleItalic(): void {
    this.editor?.chain().focus().toggleItalic().run();
  }

  toggleUnderline(): void {
    this.editor?.chain().focus().toggleUnderline().run();
  }

  toggleStrike(): void {
    this.editor?.chain().focus().toggleStrike().run();
  }

  toggleCode(): void {
    this.editor?.chain().focus().toggleCode().run();
  }

  setHeading(level: 2 | 3 | 4): void {
    this.editor?.chain().focus().toggleHeading({ level }).run();
  }

  toggleBulletList(): void {
    this.editor?.chain().focus().toggleBulletList().run();
  }

  toggleOrderedList(): void {
    this.editor?.chain().focus().toggleOrderedList().run();
  }

  toggleBlockquote(): void {
    this.editor?.chain().focus().toggleBlockquote().run();
  }

  toggleCodeBlock(): void {
    this.editor?.chain().focus().toggleCodeBlock().run();
  }

  setHorizontalRule(): void {
    this.editor?.chain().focus().setHorizontalRule().run();
  }

  setLink(): void {
    if (!this.editor) {
      return;
    }
    const previous = this.editor.getAttributes('link')['href'];
    const href = window.prompt('URL (https://, /path, or mailto:)', previous ?? 'https://');
    if (href === null) {
      return;
    }
    if (href === '') {
      this.editor.chain().focus().extendMarkRange('link').unsetLink().run();
      return;
    }
    this.editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
  }

  async onImageSelected(event: Event): Promise<void> {
    const inputEl = event.target as HTMLInputElement;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (!file || !this.editor) {
      return;
    }

    this.imageUploading.set(true);
    this.imageErrorKey.set(null);

    try {
      const result = await uploadImageAndWaitReady(
        {
          createIntent: (key, body) => firstValueFrom(this.mediaApi.createUploadIntent(key, body)),
          putBytes: async (uploadUrl, blob, mimeType) => {
            const response = await fetch(uploadUrl, {
              method: 'PUT',
              body: blob,
              headers: { 'Content-Type': mimeType },
            });
            if (!response.ok) {
              throw new Error('UPLOAD_PUT_FAILED');
            }
          },
          complete: (mediaId) => firstValueFrom(this.mediaApi.completeUpload(mediaId)),
          getStatus: (mediaId) => firstValueFrom(this.mediaApi.getAsset(mediaId)),
          pollIntervalMs: 800,
          maxAttempts: 30,
          sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          newIdempotencyKey: () => crypto.randomUUID(),
        },
        file,
        file,
      );

      this.editor.chain().focus().setImage({ src: result.src, alt: file.name }).run();
    } catch {
      this.imageErrorKey.set('contentEditor.errors.imageUploadFailed');
    } finally {
      this.imageUploading.set(false);
    }
  }
}
