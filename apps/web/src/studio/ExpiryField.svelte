<script lang="ts">
  // The one expiry control: a publication's default in its settings, one entry's own in Publish.
  import { EXPIRY_OPTIONS, expiryOf, expiryValue, type Expiry } from './expiry';

  interface Props {
    value: Expiry;
    disabled?: boolean;
    onChange: (next: Expiry) => void;
  }

  let { value, disabled = false, onChange }: Props = $props();
  const id = $props.id();
</script>

<div class="mp-field">
  <label class="mp-label" for={id}>Expires</label>
  <select class="mp-input" {id} value={expiryValue(value)} {disabled} data-part="expires" onchange={(event) => onChange(expiryOf(event.currentTarget.value))}>
    {#each EXPIRY_OPTIONS as option (option.value)}<option value={option.value}>{option.label}</option>{/each}
  </select>
</div>
