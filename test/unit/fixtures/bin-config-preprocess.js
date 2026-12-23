export default {
  hooks: {
    preprocess(markdown) {
      return markdown.replace('TITLE', '# Example');
    },
  },
};
