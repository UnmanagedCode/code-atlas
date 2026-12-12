require 'json'
require_relative 'util/helper'

LIMIT = 10

module Acme
  module Billing
    class Store < Base
      include Comparable
      extend Forwardable
      attr_reader :name

      MAX = 5

      def initialize(name)
        @name = name
        setup
        helper.run(1)
      end

      def valid?
        !@name.nil?
      end

      def save!
        puts "x  y"
        Util.run(@name)
        @items.each { |i| i.touch }
      end

      def name=(v)
        @name = v
      end

      def self.build(x)
        new(x)
      end

      def text
        <<~EOT
          line one
            line two
        EOT
      end

      class << self
        def create; end
      end

      protected

      def prot; end

      private

      def secret
        1
      end

      public

      def open; end

      def late; end
      private :late
    end
  end
end

class Acme::Billing::Other
  def run; end
end

def free(a)
  a
end
