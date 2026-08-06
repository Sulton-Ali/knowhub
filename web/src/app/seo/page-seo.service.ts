import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';

import type { ContentPageSeo, HreflangAlternate } from './build-content-page-seo';

const HREFLANG_MARKER = 'data-knowhub-hreflang';

export type StaticPageSeo = {
  documentTitle: string;
  description: string | null;
  canonicalUrl: string;
  ogType?: 'website' | 'article';
  hreflangAlternates?: HreflangAlternate[];
};

@Injectable({ providedIn: 'root' })
export class PageSeoService {
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);
  private readonly document = inject(DOCUMENT);

  applyContentPageSeo(seo: ContentPageSeo): void {
    this.applyCommon({
      documentTitle: seo.documentTitle,
      description: seo.description,
      canonicalUrl: seo.canonicalUrl,
      ogType: seo.og.type,
      ogTitle: seo.og.title,
      ogDescription: seo.og.description,
      ogUrl: seo.og.url,
      ogImageUrl: seo.og.imageUrl,
      hreflangAlternates: seo.hreflangAlternates,
    });
  }

  applyStaticPageSeo(seo: StaticPageSeo): void {
    this.applyCommon({
      documentTitle: seo.documentTitle,
      description: seo.description,
      canonicalUrl: seo.canonicalUrl,
      ogType: seo.ogType ?? 'website',
      ogTitle: seo.documentTitle,
      ogDescription: seo.description,
      ogUrl: seo.canonicalUrl,
      ogImageUrl: null,
      hreflangAlternates: seo.hreflangAlternates ?? [],
    });
  }

  private applyCommon(input: {
    documentTitle: string;
    description: string | null;
    canonicalUrl: string;
    ogType: 'website' | 'article';
    ogTitle: string;
    ogDescription: string | null;
    ogUrl: string;
    ogImageUrl: string | null;
    hreflangAlternates: HreflangAlternate[];
  }): void {
    this.title.setTitle(input.documentTitle);

    this.setMetaName('description', input.description);
    this.setMetaProperty('og:title', input.ogTitle);
    this.setMetaProperty('og:description', input.ogDescription);
    this.updateMetaProperty('og:type', input.ogType);
    this.updateMetaProperty('og:url', input.ogUrl);
    this.setMetaProperty('og:image', input.ogImageUrl);

    this.setCanonicalLink(input.canonicalUrl);
    this.setHreflangLinks(input.hreflangAlternates);
  }

  private setMetaName(name: string, content: string | null): void {
    if (content) {
      this.meta.updateTag({ name, content }, `name='${name}'`);
    } else {
      this.meta.removeTag(`name='${name}'`);
    }
  }

  private setMetaProperty(property: string, content: string | null): void {
    if (content) {
      this.meta.updateTag({ property, content }, `property='${property}'`);
    } else {
      this.meta.removeTag(`property='${property}'`);
    }
  }

  private updateMetaProperty(property: string, content: string): void {
    this.meta.updateTag({ property, content }, `property='${property}'`);
  }

  private setCanonicalLink(href: string): void {
    const head = this.document.head;
    let link = head.querySelector<HTMLLinkElement>("link[rel='canonical']");
    if (!link) {
      link = this.document.createElement('link');
      link.setAttribute('rel', 'canonical');
      head.appendChild(link);
    }
    link.setAttribute('href', href);
  }

  private setHreflangLinks(alternates: HreflangAlternate[]): void {
    const head = this.document.head;
    for (const existing of head.querySelectorAll(`link[${HREFLANG_MARKER}]`)) {
      existing.remove();
    }
    for (const alt of alternates) {
      const link = this.document.createElement('link');
      link.setAttribute('rel', 'alternate');
      link.setAttribute('hreflang', alt.hreflang);
      link.setAttribute('href', alt.href);
      link.setAttribute(HREFLANG_MARKER, '');
      head.appendChild(link);
    }
  }
}
