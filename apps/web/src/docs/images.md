---
title: Add images
description: Add an image to a draft, choose how it is drawn, and use an image from another site.
path: /docs/images
---

An issue holds up to 3 images.

## Add an image

1. In the draft, put the cursor where the image goes.
2. Select the **Image** icon, then choose a JPEG, PNG or WebP file.
3. In **Describe this image**, enter what the image shows. Studio does not publish an image without a description.

Studio refuses GIF and SVG files and moving images. If an iPhone photo does not open, choose a JPEG.

To change an image, select it, then **Replace** or **Remove**.

## Choose a treatment

A treatment is how the image is drawn. A smaller treatment makes a shorter link.

1. Select the image, then **Treatment**. Studio lists each treatment with its size, smallest first.
2. Select a treatment.

**Dots** and **Line** are the smallest. **Photo** keeps the picture as it is and is the largest.

A note on a treatment says what it costs:

- **Long link**: some apps cut a link this long.
- **File only**: the issue no longer fits a link. Share it as a file.
- **Over 16 KB**: the image is too large for this treatment.

## Use an image from another site

The link then holds the image's address and a small placeholder, not the image.

1. In the draft, select **Writing**, then **Markdown**.
2. Type `![The far ridge](ADDRESS)`. For `ADDRESS`, give the image's `https` address.
3. Select **Markdown**, then **Writing**. Studio shows the placeholder.

The reader's browser loads the image when the reader selects it. The site that hosts it then learns the reader's IP address.

Use an address on the public internet. manifest.page does not load an image from a private network address, such as `localhost` or `192.168.1.1`, and shows **Not loaded · private address** in its place.

If Studio shows **This site does not allow it. Download the image and add the file.**, add the image as a file.
