export default {
  async: true,
  hooks: {
    async preprocess(markdown) {
      await Promise.resolve();
      return markdown.replace('TITLE', '# Example');
    },
  },
};
