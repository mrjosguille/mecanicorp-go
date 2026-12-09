import { createClient } from '@supabase/supabase-js'

const supabaseUrl = 'https://zcexgmrsgrdsutbzoyef.supabase.co'
const supabaseAnonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpjZXhnbXJzZ3Jkc3V0YnpveWVmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ0MTQ2ODQsImV4cCI6MjEwOTk5MDY4NH0.eJLNdT7UpUHbk9i--pqSZsA6ajSx0oq-UpctjjZrFhc'

export const supabase = createClient(supabaseUrl, supabaseAnonKey)