import type { Schema, Struct } from '@strapi/strapi';

export interface HomeHero extends Struct.ComponentSchema {
  collectionName: 'components_home_heroes';
  info: {
    displayName: 'Hero';
  };
  attributes: {
    badge: Schema.Attribute.String;
    ctaPrimary: Schema.Attribute.String;
    ctaSecondary: Schema.Attribute.String;
    stats: Schema.Attribute.Component<'shared.stat', true>;
    sub: Schema.Attribute.Text;
    title: Schema.Attribute.String;
  };
}

export interface SharedField extends Struct.ComponentSchema {
  collectionName: 'components_shared_fields';
  info: {
    displayName: 'Field';
  };
  attributes: {
    hint: Schema.Attribute.Text;
    label: Schema.Attribute.String;
    placeholder: Schema.Attribute.String;
  };
}

export interface SharedLegalDoc extends Struct.ComponentSchema {
  collectionName: 'components_shared_legal_docs';
  info: {
    displayName: 'Legal-doc';
  };
  attributes: {
    crumbName: Schema.Attribute.String;
    intro: Schema.Attribute.Blocks;
    pageTitle: Schema.Attribute.String;
    sections: Schema.Attribute.Component<'shared.legal-section', true>;
    seoDescription: Schema.Attribute.Text;
    seoTitle: Schema.Attribute.String;
  };
}

export interface SharedLegalSection extends Struct.ComponentSchema {
  collectionName: 'components_shared_legal_sections';
  info: {
    displayName: 'Legal-section';
  };
  attributes: {
    body: Schema.Attribute.Blocks;
    heading: Schema.Attribute.String;
  };
}

export interface SharedSeo extends Struct.ComponentSchema {
  collectionName: 'components_shared_seos';
  info: {
    displayName: 'SEO';
  };
  attributes: {
    description: Schema.Attribute.Text;
    title: Schema.Attribute.String;
  };
}

export interface SharedStat extends Struct.ComponentSchema {
  collectionName: 'components_shared_stats';
  info: {
    displayName: 'Stat';
  };
  attributes: {
    label: Schema.Attribute.String;
    value: Schema.Attribute.String;
  };
}

export interface SharedTitleDesc extends Struct.ComponentSchema {
  collectionName: 'components_shared_title_descs';
  info: {
    displayName: 'Title-desc';
  };
  attributes: {
    description: Schema.Attribute.Text;
    title: Schema.Attribute.String;
  };
}

declare module '@strapi/strapi' {
  export module Public {
    export interface ComponentSchemas {
      'home.hero': HomeHero;
      'shared.field': SharedField;
      'shared.legal-doc': SharedLegalDoc;
      'shared.legal-section': SharedLegalSection;
      'shared.seo': SharedSeo;
      'shared.stat': SharedStat;
      'shared.title-desc': SharedTitleDesc;
    }
  }
}
